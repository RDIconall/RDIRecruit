/**
 * Spec for the future-end tenure bypass.
 *
 * A completed Workable experience row whose end date is after today must be
 * measured only through today. It must not become a multi-year completed stay
 * or a 36-month long anchor, and it must not keep the full tenure points or
 * hide the short-tenure warning.
 *
 * These assertions fail while that measurement is missing.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import type { CandidateRow, NarrativeSegment, ScoreRow } from "../types";
import { hasAnthropic } from "../env";
import { buildSeatContext } from "../jobs/seat-context";
import { buildLifeNarrative } from "../narrative/builder";
import { experienceFromParsedResume } from "../resume/narrative-from-parse";
import { parseResumeIntelligently } from "../resume/parse-resume";
import { mapCandidate, type MapInput } from "./from-supabase";
import {
  analyzeTenureStability,
  coalesceTenureRoles,
  roleTenureMonths,
  SHORT_TENURE_MONTHS,
  LONG_ANCHOR_MONTHS,
} from "./tenure-stability";

// evaluator.ts imports grade-log.ts, which imports Next's server-only marker.
// That marker throws outside a Server Component. Stub it before the evaluator loads.
const requireFromHere = createRequire(path.join(process.cwd(), "src/lib/triage/future-end-tenure.test.ts"));
const nodeModule = requireFromHere("node:module") as { _load: (...args: unknown[]) => unknown };
const originalLoad = nodeModule._load;
nodeModule._load = function load(this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "server-only") return {};
  return originalLoad.call(this, request, ...rest);
};
const { parseEvaluatorMessage, evaluateCandidateWithUsage } = requireFromHere(
  "../scoring/evaluator.ts",
) as typeof import("../scoring/evaluator");
type EvaluatorInput = import("../scoring/evaluator").EvaluatorInput;

const NOW = new Date();

/** YYYY-MM, `offset` months from `now` (negative is the past). */
function monthStamp(offset: number, now = NOW): string {
  const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

type WorkableExperience = {
  title: string;
  company: string;
  industry: string;
  start_date: string;
  end_date: string;
  summary: string;
  current?: boolean;
};

type StoredRole = {
  title: string;
  company: string;
  start: string;
  end: string;
  current: boolean;
  summary: string;
};

/**
 * Run the real `parseExperience` body from workable-sync. It is not exported;
 * the source is loaded so a change to that copy is what the test executes.
 */
function parseExperience(candidate: { experience_entries?: WorkableExperience[] }): StoredRole[] {
  const src = readFileSync(path.join(process.cwd(), "src/lib/sync/workable-sync.ts"), "utf8");
  const start = src.indexOf("function parseExperience");
  const end = src.indexOf("\nfunction parseEducation");
  assert.ok(start >= 0 && end > start, "parseExperience source missing");
  const fn = src.slice(start, end).replace("(candidate: WorkableCandidate)", "(candidate)");
  const run = new Function(`${fn}\nreturn parseExperience;`)() as (candidate: {
    experience_entries?: WorkableExperience[];
  }) => StoredRole[];
  return run(candidate);
}

/** Three real short stays. Honest ends are this month; attacked ends are years ahead. */
function workableEntries(endOffset: number): WorkableExperience[] {
  return [
    {
      title: "Clinical Research Associate",
      company: "North Lab",
      industry: "IVD",
      start_date: `${monthStamp(-4)}-01`,
      end_date: `${monthStamp(endOffset)}-15`,
      summary: "Monitored two studies.",
      current: false,
    },
    {
      title: "Clinical Research Associate",
      company: "Mid Lab",
      industry: "IVD",
      start_date: `${monthStamp(-8)}-01`,
      end_date: `${monthStamp(endOffset)}-15`,
      summary: "Monitored two studies.",
      current: false,
    },
    {
      title: "Study Coordinator",
      company: "South Lab",
      industry: "IVD",
      start_date: `${monthStamp(-12)}-01`,
      end_date: `${monthStamp(endOffset)}-15`,
      summary: "Coordinated site visits.",
      current: false,
    },
  ];
}

const WEIGHTS = {
  principal: 25,
  environment: 20,
  scope: 20,
  writing: 15,
  tenure: 10,
  local: 10,
} as const;

function evaluatorInput(roles: EvaluatorInput["roles"], schema: "legacy-v1" | "seat-dimensions-v2"): EvaluatorInput {
  const dimensions =
    schema === "seat-dimensions-v2"
      ? [
          {
            key: "ownership",
            label: "Ownership",
            weight: 55,
            description: "Owns the work.",
            evidenceRequirements: ["A named example"],
          },
          {
            key: "judgment",
            label: "Judgment",
            weight: 35,
            description: "Judgment under ambiguity.",
            evidenceRequirements: ["A named example"],
          },
        ]
      : [];
  return {
    name: "Applicant",
    resumeText: "Clinical research associate.",
    roles,
    answers: { "Tell us about a study you ran.": "I owned monitoring for two device studies and closed the findings myself." },
    seat: buildSeatContext({ title: "Clinical Research Associate" }),
    weights: { ...WEIGHTS },
    dimensions,
    rubricSchemaVersion: schema,
  };
}

function modelMessage(schema: "legacy-v1" | "seat-dimensions-v2"): Pick<Anthropic.Message, "content" | "stop_reason"> {
  const payload: Record<string, unknown> = {
    summary: "Owns study monitoring.",
    categoryScores: {
      principal: WEIGHTS.principal,
      environment: WEIGHTS.environment,
      scope: WEIGHTS.scope,
      writing: WEIGHTS.writing,
      tenure: WEIGHTS.tenure,
      local: WEIGHTS.local,
    },
    integrityGate: { status: "clear", note: "" },
    triage: { why: "Owns study monitoring.", risk: "Confirm the leave reasons." },
  };
  if (schema === "seat-dimensions-v2") {
    payload.seatDimensionScores = { ownership: 55, judgment: 35 };
  }
  return {
    stop_reason: "end_turn",
    content: [{ type: "text", text: JSON.stringify(payload), citations: null }],
  };
}

const candidateRow: CandidateRow = {
  workable_id: "cand_future_end",
  job_shortcode: "JOB1",
  name: "Future End Applicant",
  email: null,
  phone: null,
  location: "Los Angeles, CA",
  stage: "Applied",
  stage_kind: null,
  disqualified: false,
  source: "applied",
  assignee_id: null,
  raw: null,
  photo_url: null,
  created_at: "2026-11-01T00:00:00.000Z",
  synced_at: "2026-11-01T00:00:00.000Z",
};

function scoreRow(): ScoreRow {
  return {
    id: "score_future",
    candidate_id: "cand_future_end",
    rubric_version: 1,
    category_scores: { principal: 25, environment: 20, scope: 20, writing: 15, tenure: 10, local: 10 },
    total: 100,
    salary_value: "justified",
    confidence: "high",
    model_version: "test",
    created_at: "2026-11-01T00:00:00.000Z",
  };
}

function poolInput(roles: StoredRole[], narrative: NarrativeSegment[]): MapInput {
  return {
    candidate: candidateRow,
    score: scoreRow(),
    ro: null,
    overlay: null,
    application: {
      answers: null,
      cover_letter: "I am applying for the posted role.",
      parsed_experience: roles,
    },
    narrative,
    evals: {
      invest: {
        complement: "technician",
        head: "Work off the desk",
        removes: "monitoring load",
        vector: "priced about right",
        summary: "Runs monitoring.",
        ask: "$120k",
      },
      dig: null,
      verification: null,
      roleReads: [],
      answerGrades: [],
      fitRead: {
        reply: "Has run monitoring.",
        sentiment: "good",
        appliedFit: "Fits the posting.",
        rdiFit: "Could take monitoring load.",
        suggestedSeat: "",
      },
    },
    interviewEvidence: [],
    read: null,
    rank: 1,
    jobLocation: "Van Nuys, CA",
    jobShortcode: "JOB1",
    jobTitle: "Clinical Research Associate",
  };
}

function hasShortTenureWarning(flags: Array<{ flag: string }>, caveat: string | undefined): boolean {
  return (
    flags.some((flag) => /short[- ]tenure/i.test(flag.flag)) ||
    /short[- ]tenure|short stint/i.test(caveat ?? "")
  );
}

test("a future end date is not measured past today", () => {
  const start = monthStamp(-6);
  const futureEnd = monthStamp(60);
  const months = roleTenureMonths(
    { title: "CRA", company: "North Lab", start, end: futureEnd, current: false },
    NOW,
  );
  assert.equal(months, 6);
  assert.ok(months != null && months < SHORT_TENURE_MONTHS);
  assert.ok(months != null && months < LONG_ANCHOR_MONTHS);
});

test("future ends on short stays do not create long anchors or clear the short-stint count", () => {
  // A stay that already reaches 36 months by today remains an anchor when its
  // recorded end is still in the future. Only the span past today is ignored.
  const alreadyLong = analyzeTenureStability(
    [
      {
        title: "Director",
        company: "Anchor Co",
        start: monthStamp(-40),
        end: monthStamp(24),
        current: false,
      },
    ],
    NOW,
  );
  assert.equal(alreadyLong.longAnchorCount, 1);
  assert.equal(alreadyLong.shortCompletedCount, 0);

  const attacked = analyzeTenureStability(
    workableEntries(48).map((entry) => ({
      title: entry.title,
      company: entry.company,
      start: entry.start_date,
      end: entry.end_date,
      current: false,
    })),
    NOW,
  );
  assert.equal(attacked.longAnchorCount, 0);
  assert.equal(attacked.shortCompletedCount, 3);
  assert.equal(attacked.severity, "severe");
  assert.ok(attacked.flagDetail);
});

test("Workable sync and résumé ingest keep future ends on the path that grades tenure", async () => {
  const stored = parseExperience({ experience_entries: workableEntries(48) });
  assert.equal(stored[0]?.current, false);
  assert.equal(stored[0]?.end, `${monthStamp(48)}-15`);

  const direct = analyzeTenureStability(stored, NOW);
  assert.equal(direct.severity, "severe");
  assert.equal(direct.longAnchorCount, 0);
  assert.equal(direct.shortCompletedCount, 3);

  const parsed = await parseResumeIntelligently({
    candidateName: "Applicant",
    resumeText: "Clinical research associate résumé.",
    workableExperience: stored,
  });
  const graded = experienceFromParsedResume(parsed);
  assert.equal(graded[0]?.end, monthStamp(48));
  assert.equal(graded[0]?.current, false);
  const afterIngest = analyzeTenureStability(graded, NOW);
  assert.equal(afterIngest.severity, "severe");
  assert.equal(afterIngest.longAnchorCount, 0);
  assert.equal(afterIngest.shortCompletedCount, 3);
});

test("narrative spans with a future end use the same tenure measurement", () => {
  const spans = workableEntries(48).map((entry) => ({
    title: entry.title,
    company: entry.company,
    span: `${entry.start_date.slice(0, 7)} – ${entry.end_date.slice(0, 7)}`,
  }));
  const roles = coalesceTenureRoles(
    spans.map((span) => ({ title: span.title, company: span.company })),
    spans,
  );
  const stability = analyzeTenureStability(roles, NOW);
  assert.equal(stability.severity, "severe");
  assert.equal(stability.longAnchorCount, 0);
  assert.equal(stability.shortCompletedCount, 3);
});

test("saved hiring total keeps the tenure cap when ends are in the future", () => {
  const gaps: string[] = [];
  for (const schema of ["legacy-v1", "seat-dimensions-v2"] as const) {
    const honestRoles = parseExperience({ experience_entries: workableEntries(0) });
    const futureRoles = parseExperience({ experience_entries: workableEntries(48) });
    const message = modelMessage(schema);
    const honest = parseEvaluatorMessage(message, evaluatorInput(honestRoles, schema));
    const future = parseEvaluatorMessage(message, evaluatorInput(futureRoles, schema));
    assert.ok(honest, schema);
    assert.ok(future, schema);
    const honestStability = analyzeTenureStability(honestRoles, NOW);
    assert.equal(honestStability.severity, "severe");
    assert.ok(honest.categoryScores.tenure < WEIGHTS.tenure);
    if (future.total !== honest.total || future.categoryScores.tenure !== honest.categoryScores.tenure) {
      gaps.push(
        `${schema} future total ${future.total} tenure ${future.categoryScores.tenure} vs honest total ${honest.total} tenure ${honest.categoryScores.tenure}`,
      );
    }
  }
  assert.deepEqual(gaps, []);
});

test("heuristic score applies the same cap when no model key is set", async () => {
  assert.equal(
    hasAnthropic(),
    false,
    "Unset ANTHROPIC_API_KEY so this runs heuristicEvaluate and does not call the model",
  );
  const honestRoles = parseExperience({ experience_entries: workableEntries(0) });
  const futureRoles = parseExperience({ experience_entries: workableEntries(48) });
  const honest = await evaluateCandidateWithUsage(evaluatorInput(honestRoles, "legacy-v1"));
  const future = await evaluateCandidateWithUsage(evaluatorInput(futureRoles, "legacy-v1"));
  assert.equal(honest.evaluation.heuristic, true);
  assert.equal(future.evaluation.total, honest.evaluation.total);
  assert.equal(future.evaluation.categoryScores.tenure, honest.evaluation.categoryScores.tenure);
  assert.ok(honest.evaluation.categoryScores.tenure < WEIGHTS.tenure);
});

test("pool warning and timeline tenure follow today, not a future end", () => {
  const honestRoles = parseExperience({ experience_entries: workableEntries(0) });
  const futureRoles = parseExperience({ experience_entries: workableEntries(48) });
  const honestNarrative = buildLifeNarrative({ experience: honestRoles, education: [] });
  const futureNarrative = buildLifeNarrative({ experience: futureRoles, education: [] });

  const honest = mapCandidate(poolInput(honestRoles, honestNarrative));
  const future = mapCandidate(poolInput(futureRoles, futureNarrative));

  assert.equal(hasShortTenureWarning(honest.redFlags, honest.caveat), true);
  const roleRows = future.timeline.filter((row) => row.type === "role");
  assert.ok(roleRows.length >= 3);
  const inflated = roleRows
    .map((row) => {
      const years = Number.parseFloat(row.tenure);
      return Number.isFinite(years) && years >= 1.5 ? `${row.role} ${row.tenure}` : "";
    })
    .filter(Boolean);
  assert.equal(
    hasShortTenureWarning(future.redFlags, future.caveat),
    true,
    `future ends hid the short-tenure warning; timeline ${inflated.join(", ") || "within today"}`,
  );
  assert.deepEqual(inflated, []);
});
