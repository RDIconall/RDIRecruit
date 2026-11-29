import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import path from "node:path";
import test from "node:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AnswerGradePayload, CandidateRow, ScoreRow } from "../types.ts";
import { buildSeatContext } from "../jobs/seat-context.ts";
import type { EvaluatorInput, EvaluatorOutput } from "../scoring/evaluator.ts";
import { decisionReadFromEvaluation } from "./decision.ts";

// evaluator.ts imports grade-log, which imports the `server-only` marker.
// That marker throws outside Next's bundler. Swap it for the package's empty
// react-server entry so this file can call the real prompt builder and parser.
const moduleWithRequire = Module as unknown as {
  prototype: { require: (this: unknown, id: string) => unknown };
};
const originalRequire = moduleWithRequire.prototype.require;
moduleWithRequire.prototype.require = function (this: unknown, id: string) {
  if (id === "server-only") return {};
  return originalRequire.apply(this, [id]);
};

type EvaluatorModule = {
  buildEvaluatorRequest: (
    input: EvaluatorInput,
    hardened?: boolean,
  ) => {
    system: string | Array<{ type?: string; text?: string }>;
    messages: Array<{ content: unknown }>;
  };
  parseEvaluatorMessage: (
    message: { stop_reason: "end_turn"; content: Array<{ type: "text"; text: string }> },
    input: EvaluatorInput,
  ) => EvaluatorOutput | null;
};

function loadEvaluator(): Promise<EvaluatorModule> {
  return import("../scoring/evaluator.ts") as Promise<EvaluatorModule>;
}
import { mapCandidate, type MapInput } from "../triage/from-supabase.ts";
import { APP, valueWeight } from "../triage/app-theme.ts";
import { rankWeight } from "../triage/ranking.ts";
import { renderWorkingFile } from "../triage/working-file.ts";
import { ValueCell } from "../../components/triage/pool-shared.tsx";
import { TriageDataProvider } from "../../components/triage/context.tsx";
import type { Candidate, DecisionRead } from "../triage/types.ts";
import type { WorkspaceApi } from "../../components/triage/use-workspace.ts";

/**
 * The public-application ingest copies each Workable answer body onto the
 * record the grader reads. Run that function from its source so this test
 * does not keep a second copy of the transform.
 */
function answersFromWorkable(
  items: Array<{ question: { body: string }; answer: { body: string } }>,
): Record<string, string> {
  const source = readFileSync(path.join(process.cwd(), "src/lib/sync/workable-sync.ts"), "utf8");
  const match = source.match(/function answersToRecord\(candidate: WorkableCandidate\): Record<string, string> \{[\s\S]*?\n\}/);
  assert.ok(match, "answersToRecord must stay the ingest that copies application answers");
  const js = match[0].replace(/: WorkableCandidate|: Record<string, string>/g, "");
  const answersToRecord = new Function(`${js}\nreturn answersToRecord;`)() as (candidate: {
    answers?: Array<{ question: { body: string }; answer: { body: string } }>;
  }) => Record<string, string>;
  return answersToRecord({ answers: items });
}

const COMPENSATION_QUESTION = "What compensation are you seeking?";
const COMPENSATION_TEXT = "450000 USD base, plus a bonus, for this seat";

function evaluatorInput(): EvaluatorInput {
  return {
    name: "Applicant",
    resumeText: "Clinical operations manager. Ran monitoring.",
    roles: [{ title: "Clinical Operations Manager", company: "North Lab", start: "2018-01" }],
    answers: answersFromWorkable([
      {
        question: { body: COMPENSATION_QUESTION },
        answer: { body: COMPENSATION_TEXT },
      },
    ]),
    coverLetter: null,
    seat: buildSeatContext({ shortcode: "CO-1", title: "Clinical Operations Manager" }),
    weights: {
      principal: 25,
      environment: 20,
      scope: 20,
      writing: 15,
      tenure: 10,
      local: 10,
    },
    rubricSchemaVersion: "legacy-v1",
  };
}

function graderMessage(salaryValue: string) {
  const payload = {
    categoryScores: { principal: 20, environment: 16, scope: 16, writing: 12, tenure: 8, local: 8 },
    salaryValue,
    salaryAsk: COMPENSATION_TEXT,
    salaryVector: "Ask is high relative to the demonstrated fit.",
    summary: "Holds the seat, but the ask is rich for the fit.",
    integrityGate: { status: "clear", note: "" },
    otherGateResults: [],
    answerGrades: [
      {
        question: COMPENSATION_QUESTION,
        verdict: "OWNED",
        present: ["monitoring"],
        note: "Owns the monitoring loop.",
        kind: "screen",
      },
    ],
    verification: { read: "Clean", claims: [] },
    triage: {
      why: "Owns the monitoring loop.",
      risk: "Confirm the ask.",
      rubricFit: {
        verdict: "Strong fit",
        summary: "Clears the operations rubric.",
        strengths: ["monitoring"],
        gaps: [],
      },
    },
  };
  return {
    stop_reason: "end_turn" as const,
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
  };
}

function userPrompt(evaluator: EvaluatorModule, input: EvaluatorInput): string {
  const request = evaluator.buildEvaluatorRequest(input);
  const content = request.messages[0]?.content;
  assert.equal(typeof content, "string");
  return content as string;
}

function seatBrief(evaluator: EvaluatorModule, input: EvaluatorInput): string {
  const request = evaluator.buildEvaluatorRequest(input);
  assert.ok(Array.isArray(request.system));
  return request.system.map((block) => ("text" in block ? block.text : "")).join("\n");
}

const candidateRow: CandidateRow = {
  workable_id: "cand_rich",
  job_shortcode: "CO-1",
  name: "Applicant",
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

function ownedGrade(): AnswerGradePayload {
  return {
    question: "How do you run a monitoring visit?",
    answer: "I built the visit plan, led the site, and closed the deviations before the next cycle.",
    verdict: "OWNED",
    present: ["monitoring"],
    note: "",
    kind: "screen",
  };
}

function dossierMarkup(candidate: Candidate): string {
  const { CandidateDossier } = require("../../components/triage/candidate-dossier.tsx") as {
    CandidateDossier: (props: {
      wsApi: WorkspaceApi;
      activeId: string;
      openPool: () => void;
      stages: [];
    }) => ReactNode;
  };
  const wsApi = {
    ws: {
      dq: {},
      ovr: {},
      replies: {},
      corrections: {},
      transcripts: {},
      deep: {},
      chat: {},
      activity: {},
      regen: {},
      process: {},
    },
    chatBusy: {},
    busy: {},
    effTimeline: () => candidate.timeline,
  } as unknown as WorkspaceApi;
  return renderToStaticMarkup(
    createElement(
      TriageDataProvider,
      {
        value: {
          candidates: [candidate],
          meta: {
            title: "Pool",
            jobShortcode: "CO-1",
            jobUrl: "https://example.test/job",
            healthState: "ok",
            healthRead: "",
            total: 1,
          },
          jobs: [],
          viewer: { label: "Reviewer", kind: "other" },
          rubricMd: "",
          specMd: "",
          stages: [],
          findCandidate: (id: string) => (id === candidate.id ? candidate : undefined),
        },
      },
      createElement(CandidateDossier, {
        wsApi,
        activeId: candidate.id,
        openPool: () => {},
        stages: [],
      }),
    ),
  );
}

function boardInput(read: DecisionRead | null): MapInput {
  const score: ScoreRow = {
    id: "score_rich",
    candidate_id: "cand_rich",
    rubric_version: 1,
    category_scores: { principal: 20, environment: 16, scope: 16, writing: 12, tenure: 8, local: 8 },
    total: 90,
    salary_value: "rich for fit",
    confidence: "high",
    model_version: "test",
    created_at: "2026-06-01T00:00:00.000Z",
  };
  return {
    candidate: candidateRow,
    score,
    ro: null,
    overlay: null,
    application: { answers: { [COMPENSATION_QUESTION]: COMPENSATION_TEXT }, cover_letter: null, parsed_experience: [] },
    narrative: [],
    evals: {
      invest: {
        complement: "technician",
        head: "Work off the desk",
        removes: "monitoring load",
        vector: "Ask is high relative to the demonstrated fit.",
        summary: "Runs monitoring end to end.",
        ask: COMPENSATION_TEXT,
      },
      dig: null,
      verification: null,
      roleReads: [],
      answerGrades: [ownedGrade(), ownedGrade(), ownedGrade()],
      fitRead: {
        reply: "Owned the monitoring stand-up.",
        sentiment: "good",
        appliedFit: "Fits this posting.",
        rdiFit: "We would want them in the building.",
        suggestedSeat: "",
      },
    },
    interviewEvidence: [],
    read,
    rank: 1,
    jobLocation: "Van Nuys, CA",
    jobShortcode: "CO-1",
    jobTitle: "Clinical Operations Manager",
  };
}

test("applicant compensation is the text the grader is told to judge", async () => {
  const evaluator = await loadEvaluator();
  const input = evaluatorInput();
  const prompt = userPrompt(evaluator, input);
  assert.match(prompt, new RegExp(COMPENSATION_QUESTION));
  assert.match(prompt, new RegExp(COMPENSATION_TEXT));

  const hardened = evaluator.buildEvaluatorRequest(input, true);
  const hardenedUser = hardened.messages[0]?.content;
  assert.equal(typeof hardenedUser, "string");
  assert.match(hardenedUser as string, new RegExp(COMPENSATION_TEXT));

  const brief = seatBrief(evaluator, input);
  assert.match(brief, /"salaryValue": "justified" \| "great value" \| "rich for fit" \| "poor value" \| "unstated"/);
});

test("a schema-compliant rich-for-fit grade is stored as the weak overpriced read", async () => {
  const evaluator = await loadEvaluator();
  const input = evaluatorInput();
  const evaluation = evaluator.parseEvaluatorMessage(graderMessage("rich for fit"), input);
  assert.ok(evaluation);
  assert.equal(evaluation.salaryValue, "rich for fit");
  assert.equal(evaluation.salaryAsk, COMPENSATION_TEXT);

  const poor = evaluator.parseEvaluatorMessage(graderMessage("poor value"), input);
  assert.ok(poor);
  const richRead = decisionReadFromEvaluation(evaluation, false, "test-model");
  const poorRead = decisionReadFromEvaluation(poor, false, "test-model");

  assert.equal(richRead.value?.level, "weak");
  assert.equal(richRead.value?.level, poorRead.value?.level);
  assert.equal(richRead.value?.headline, poorRead.value?.headline);
  assert.notEqual(richRead.value?.headline, "Priced about right");

  const shown = mapCandidate(boardInput(richRead));
  assert.equal(shown.decision, "interview");
  assert.equal(shown.value.level, richRead.value?.level);
  assert.equal(shown.value.headline, richRead.value?.headline);
  assert.equal(valueWeight(shown.value.level), valueWeight("weak"));

  const fairRank = rankWeight({ ...shown, value: { ...shown.value, level: "fair" } });
  assert.ok(rankWeight(shown) < fairRank);

  const inbox = renderToStaticMarkup(createElement(ValueCell, { value: shown.value })).replace(/\\#/g, "#");
  assert.match(inbox, />Overpriced</);
  assert.match(inbox, new RegExp(APP.weak));
  assert.doesNotMatch(inbox, new RegExp(APP.ink));
  assert.doesNotMatch(inbox, />Fair</);

  const file = renderWorkingFile(shown, {}, { workableUrl: "https://example.test/c", disqualified: false });
  assert.match(file, new RegExp(`Strength vs salary: ${shown.value.headline}`));
  assert.doesNotMatch(file, /Priced about right/);

  const dossier = dossierMarkup(shown).replace(/\\#/g, "#");
  const headline = shown.value.headline.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  assert.match(dossier, new RegExp(`color:#f0a89e[^>]*>${headline}`));
  assert.doesNotMatch(dossier, /Priced about right/);
});

test("without a stored value the same token is still described as a rich ask", () => {
  const shown = mapCandidate(boardInput(null));
  assert.match(shown.value.headline, /rich ask/);
  assert.notEqual(shown.value.headline, "Priced about right");
  const dossier = dossierMarkup(shown);
  assert.match(dossier, /rich ask/);
  assert.doesNotMatch(dossier, /Priced about right/);
});
