/**
 * Spec for the experience label a public applicant can inflate.
 *
 * Workable's application form stores each role's start_date. Sync copies that
 * string onto applications.parsed_experience, and the board labels experience as
 * this year minus the earliest four-digit year. These tests pin the corrected
 * behavior:
 *
 * - Ignore a start year before 1970 or after the current calendar year.
 * - Count each remaining role's whole-year span (end year minus start year, or
 *   the current year when the role is current / has no end). Sum those spans.
 * - Show "30+ yr" only when that sum is at least 30, "${n} yr" when it is
 *   positive and under 30, and "—" when nothing in the window remains.
 * - The pool's Experience sort key is the leading integer of that label, so a
 *   short career must sort below a longer real one.
 *
 * They fail while the board still uses this year minus the earliest start year.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { runInNewContext } from "node:vm";
import type { AnswerGradePayload, CandidateRow, ScoreRow } from "../types";
import { experienceFromParsedResume } from "../resume/narrative-from-parse";
import type { ParsedResumeReview } from "../resume/types";
import { mapCandidate, type MapInput, type ParsedExperienceEntry } from "./from-supabase";
import type { FitRead } from "./fit-read";

const YEAR = new Date().getFullYear();
const WINDOW_START = 1970;

type Role = {
  title: string;
  company: string;
  start: string;
  end: string | null;
  current: boolean;
  summary?: string;
};

function loadFunction<T>(file: string, name: string): T {
  const src = readFileSync(path.join(process.cwd(), file), "utf8");
  const marker = `function ${name}(`;
  const start = src.indexOf(marker);
  if (start < 0) throw new Error(`${name} not found in ${file}`);
  const open = src.indexOf("{", start);
  let depth = 0;
  let end = -1;
  for (let i = open; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end < 0) throw new Error(`${name} body did not close in ${file}`);
  const js = ts.transpileModule(src.slice(start, end + 1), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  return runInNewContext(`${js}\n${name}`) as T;
}

/** The sync copy, executed from src/lib/sync/workable-sync.ts. */
const parseExperience = loadFunction<
  (candidate: {
    experience_entries?: Array<{
      title: string;
      company: string;
      start_date: string;
      end_date: string;
      current?: boolean;
      summary: string;
    }>;
  }) => ParsedExperienceEntry[]
>("src/lib/sync/workable-sync.ts", "parseExperience");

/** The pool column sort key, executed from src/components/triage/pool-table.tsx. */
const expNum = loadFunction<(s: string) => number>("src/components/triage/pool-table.tsx", "expNum");

function yearOf(value: string | null | undefined): number | null {
  const match = String(value ?? "").match(/\d{4}/);
  return match ? Number(match[0]) : null;
}

/** Whole-year span the board should display for these roles. */
function expectedSpan(roles: Role[]): number {
  let total = 0;
  for (const role of roles) {
    const start = yearOf(role.start);
    if (start == null || start < WINDOW_START || start > YEAR) continue;
    let end = role.current || !role.end ? YEAR : yearOf(role.end);
    if (end == null) continue;
    if (end > YEAR) end = YEAR;
    if (end < start) continue;
    total += end - start;
  }
  return total;
}

function expectedLabel(roles: Role[]): string {
  const span = expectedSpan(roles);
  if (span >= 30) return "30+ yr";
  if (span > 0) return `${span} yr`;
  return "—";
}

const candidateRow: CandidateRow = {
  workable_id: "cand_exp",
  job_shortcode: "JOB1",
  name: "Junior Applicant",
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
  created_at: "2026-06-01T00:00:00.000Z",
  synced_at: "2026-06-01T00:00:00.000Z",
};

function score(): ScoreRow {
  return {
    id: "score_exp",
    candidate_id: "cand_exp",
    rubric_version: 1,
    category_scores: { principal: 0, environment: 0, scope: 0, writing: 0, tenure: 0, local: 0 },
    total: 40,
    salary_value: "justified",
    confidence: "high",
    model_version: "test",
    created_at: "2026-06-01T00:00:00.000Z",
  };
}

function grade(): AnswerGradePayload {
  return {
    question: "How would you handle a missing source document?",
    answer: "I would escalate it to the study lead and log the deviation.",
    verdict: "OWNED",
    present: ["deviation logging"],
    note: "",
    kind: "screen",
  };
}

function fit(): FitRead {
  return {
    reply: "Early-career technician.",
    sentiment: "neutral",
    appliedFit: "Light for this posting.",
    rdiFit: "Worth a short screen.",
    suggestedSeat: "",
  };
}

function boardInput(experience: ParsedExperienceEntry[]): MapInput {
  return {
    candidate: candidateRow,
    score: score(),
    ro: null,
    overlay: null,
    application: { answers: null, cover_letter: "A real cover letter.", parsed_experience: experience },
    narrative: [],
    evals: {
      invest: {
        complement: "technician",
        head: "Work off the desk",
        removes: "monitoring load",
        vector: "priced about right",
        summary: "Two years in a lab.",
        ask: "$70k",
      },
      dig: null,
      verification: null,
      roleReads: [],
      answerGrades: [grade()],
      fitRead: fit(),
    },
    interviewEvidence: [],
    read: null,
    rank: 1,
    jobLocation: "Van Nuys, CA",
    jobShortcode: "JOB1",
  };
}

function fromWorkable(roles: Role[]) {
  const stored = parseExperience({
    experience_entries: roles.map((role) => ({
      title: role.title,
      company: role.company,
      start_date: role.start,
      end_date: role.end ?? "",
      current: role.current,
      summary: role.summary ?? "",
    })),
  });
  return mapCandidate(boardInput(stored));
}

function fromResume(roles: Role[]) {
  const parsed: ParsedResumeReview = {
    chronologySummary: "",
    dateFlags: [],
    roles: roles.map((role) => ({
      title: role.title,
      company: role.company,
      start: role.start,
      end: role.end,
      current: role.current,
      bullets: [],
      resumeLine: "",
    })),
    education: [],
    gaps: [],
    modelVersion: "test",
    parsedAt: "2026-11-29T00:00:00.000Z",
  };
  return mapCandidate(boardInput(experienceFromParsedResume(parsed)));
}

function role(start: string, end: string | null, current = false): Role {
  return { title: "Lab tech", company: "Example Lab", start, end, current };
}

const inflated: Role[] = [
  role("1970-03-01", "1971-04-01", false),
  role(`${YEAR - 4}-06-01`, null, true),
];

const beforeWindow: Role[] = [role("1965-01-01", "1968-06-01", false)];

const beforeWindowPlusRecent: Role[] = [
  role("1965-01-01", "1968-06-01", false),
  role(`${YEAR - 4}-06-01`, null, true),
];

const afterWindow: Role[] = [role("2099-01-01", "2101-01-01", false)];

const twelveYears: Role[] = [role(`${YEAR - 12}-06-01`, null, true)];

const thirtySixYears: Role[] = [role(`${YEAR - 36}-01-01`, null, true)];

test("workable start year in the distant past does not become a 30+ year career", () => {
  const view = fromWorkable(inflated);
  assert.equal(view.experience, expectedLabel(inflated));
  assert.equal(expectedLabel(inflated), "5 yr");
  assert.notEqual(view.experience, "30+ yr");
});

test("a start year before 1970 is ignored", () => {
  const alone = fromWorkable(beforeWindow);
  assert.equal(alone.experience, "—");
  assert.equal(expectedLabel(beforeWindow), "—");

  const withRecent = fromWorkable(beforeWindowPlusRecent);
  assert.equal(withRecent.experience, expectedLabel(beforeWindowPlusRecent));
  assert.equal(withRecent.experience, "4 yr");
});

test("a start year after the current year is ignored", () => {
  const view = fromWorkable(afterWindow);
  assert.equal(view.experience, "—");
});

test("resume-parsed start dates use the same span, not the earliest year", () => {
  const view = fromResume(inflated);
  assert.equal(view.experience, expectedLabel(inflated));
  assert.notEqual(view.experience, "30+ yr");
});

test("a real twelve-year career stays in the teens and a real long career stays 30+", () => {
  assert.equal(fromWorkable(twelveYears).experience, "12 yr");
  assert.equal(fromWorkable(thirtySixYears).experience, "30+ yr");
});

test("the pool Experience column does not sort the inflated applicant with long careers", () => {
  const rows = [
    { id: "inflated", label: fromWorkable(inflated).experience },
    { id: "mid", label: fromWorkable(twelveYears).experience },
    { id: "veteran", label: fromWorkable(thirtySixYears).experience },
  ];

  // pool-table.tsx sorts this column descending on the leading integer (sortDescFirst).
  const ranked = [...rows].sort((a, b) => expNum(b.label) - expNum(a.label));
  assert.equal(ranked[0].id, "veteran");
  assert.ok(expNum(rows[0].label) < expNum(rows[1].label));
  assert.ok(expNum(rows[2].label) > expNum(rows[1].label));
});
