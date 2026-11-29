import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";
import type { AnswerGradePayload, CandidateRow, ScoreRow } from "../types";
import type { EvaluatorInput } from "../scoring/evaluator";
import { compactAsk } from "../../components/triage/pool-shared";
import { askNumK, formatAsk } from "./format";
import { mapCandidate, type MapInput } from "./from-supabase";

// evaluator.ts imports grade-log.ts, which imports the Next.js "server-only"
// marker. That module's body is only `throw new Error(...)` (server-only/index.js)
// so the Next compiler can reject it in client bundles. It does not parse salary.
// Replace that marker so the real grader functions can load under node:test.
const originalRequire = Module.prototype.require;
Module.prototype.require = function (this: NodeJS.Module, id: string) {
  if (id === "server-only") return {};
  return originalRequire.call(this, id);
} as typeof Module.prototype.require;

async function loadEvaluator() {
  const loaded = (await import("../scoring/evaluator.ts")) as typeof import("../scoring/evaluator.ts") & {
    default?: typeof import("../scoring/evaluator.ts");
  };
  // tsx compiles this package to CJS, which surfaces named exports on default.
  const named = (loaded as { parseEvaluatorMessage?: unknown }).parseEvaluatorMessage;
  return typeof named === "function" ? loaded : loaded.default!;
}

/**
 * Spec for the inbox compensation column.
 *
 * An applicant's compensation sentence is stored on the hiring file as the
 * invest-head ask (the grader copies salaryAsk through unchanged). The pool
 * table shows formatAsk of that string and sorts on askNumK of the same string.
 * Magnitude words (million, billion) must be multipliers in both, in thousands,
 * and a currency-marked amount must beat a leading bare integer. These tests
 * fail while the display path returns the raw sentence and the sort key reads
 * the first plain integer as thousands.
 */

const COMPENSATION_QUESTION = "What compensation are you seeking?";

function assertAsk(raw: string, thousands: number) {
  const shown = formatAsk(raw);
  assert.equal(askNumK(raw), thousands, `sort key for ${JSON.stringify(raw)}`);
  assert.equal(compactAsk(raw), shown);
  assert.notEqual(shown, raw.trim(), `display left the raw sentence ${JSON.stringify(raw)}`);
  assert.match(shown, /^\$/, `display ${JSON.stringify(shown)} is not a parsed amount`);
  assert.equal(askNumK(shown), thousands, `display ${JSON.stringify(shown)} sorts differently from ${thousands}`);
  assert.doesNotMatch(shown, /\b[mb]illion\b/i, `display kept a magnitude word: ${JSON.stringify(shown)}`);
}

const candidateRow: CandidateRow = {
  workable_id: "cand_magnitude",
  job_shortcode: "JOB1",
  name: "Magnitude Applicant",
  email: null,
  phone: null,
  location: "Los Angeles, CA",
  stage: "Applied",
  stage_kind: null,
  disqualified: false,
  source: null,
  assignee_id: null,
  raw: null,
  photo_url: null,
  created_at: "2026-06-01T00:00:00.000Z",
  synced_at: "2026-06-01T00:00:00.000Z",
};

function score(): ScoreRow {
  return {
    id: "score_magnitude",
    candidate_id: "cand_magnitude",
    rubric_version: 1,
    category_scores: { principal: 0, environment: 0, scope: 0, writing: 0, tenure: 0, local: 0 },
    total: 70,
    salary_value: "justified",
    confidence: "high",
    model_version: "test",
    created_at: "2026-06-01T00:00:00.000Z",
  };
}

function grade(): AnswerGradePayload {
  return {
    question: COMPENSATION_QUESTION,
    answer: "2 million",
    verdict: "OWNED",
    present: [],
    note: "",
    kind: "screen",
  };
}

/** The hiring-file ask the inbox sorts and displays. Mirrors evaluations.invest_head.payload.ask. */
function inboxCandidate(ask: string) {
  const input: MapInput = {
    candidate: candidateRow,
    score: score(),
    ro: null,
    overlay: null,
    application: {
      answers: { [COMPENSATION_QUESTION]: ask },
      cover_letter: null,
      parsed_experience: [],
    },
    narrative: [],
    evals: {
      invest: {
        complement: "technician",
        head: "Work off the desk",
        removes: "monitoring load",
        vector: "priced against the load removed",
        summary: "Compensation stated on the application.",
        ask,
      },
      dig: null,
      verification: null,
      roleReads: [],
      answerGrades: [grade()],
      fitRead: null,
    },
    interviewEvidence: [],
    read: null,
    rank: 1,
    jobLocation: "Van Nuys, CA",
    jobShortcode: "JOB1",
  };
  return mapCandidate(input);
}

test("million and billion are thousands-scale multipliers in the display and the sort key", () => {
  assertAsk("2 million", 2000);
  assertAsk("$2 million", 2000);
  assertAsk("2.5 million", 2500);
  assertAsk("$2.25 million", 2250);
  assertAsk("0.5 million", 500);
  assertAsk("2million", 2000);
  assertAsk("I would need 2 million a year", 2000);
  assertAsk("USD 2 million", 2000);
  assertAsk("2 MILLION", 2000);
  assertAsk("2 million (base)", 2000);
  assertAsk("2 billion", 2_000_000);
  assertAsk("$1.2 billion", 1_200_000);
  assertAsk("2.5 billion", 2_500_000);
  assertAsk("$1 million to $2 million", 1000);
  assertAsk("1 million - 2 million", 1000);
  assertAsk("$1.5 million – $2 million", 1500);
});

test("a currency-marked amount beats a leading bare integer, including a magnitude word", () => {
  assertAsk("2, $2 million", 2000);
  assertAsk("About 2, compensation $3 million", 3000);
  assertAsk("2019, $2 million", 2000);
  assertAsk("2 years, $90k", 90);
  assertAsk("2 years experience, salary $80,000", 80);
  // Notes in parentheses stay notes. The magnitude word inside them must not
  // force the raw sentence back onto the cell or change the stated ask.
  assertAsk("$150k (not $2 million)", 150);
});

test("ordinary asks keep the existing thousands scale", () => {
  assert.equal(askNumK("$145,000-$160,000"), 145);
  assert.equal(formatAsk("$145,000-$160,000"), "$145–160k");
  assert.equal(askNumK("$130K"), 130);
  assert.equal(formatAsk("$130K"), "$130k");
  assert.equal(askNumK("110-140k negotiable"), 110);
  assert.equal(formatAsk("110-140k negotiable"), "$110–140k");
  assert.equal(askNumK("$4,000"), 4);
  assert.equal(formatAsk("$4,000"), "$4k");
  assert.equal(askNumK("$8,000"), 8);
  assert.equal(askNumK("$12,000"), 12);
  assert.equal(askNumK("$90k"), 90);
  assert.equal(formatAsk("$90k"), "$90k");
  assert.equal(askNumK("$150,000"), 150);
  assert.equal(formatAsk("$150,000"), "$150k");
  assert.equal(formatAsk("negotiable"), "—");
  assert.equal(askNumK("negotiable"), 0);
  assert.equal(askNumK(null), 0);
  assert.equal(askNumK(undefined), 0);
});

test("sorting the inbox by the ask column ranks a multi-million ask above a few thousand", () => {
  const fewThousand = ["$4,000", "$8,000", "$12,000"].map(inboxCandidate);
  const ninety = inboxCandidate("$90k");
  const million = inboxCandidate("2 million");
  const billion = inboxCandidate("$1 billion");

  // The cell and the sort key are the same stored ask. The table sorts on
  // salaryNum (pool-table accessor) and paints compactAsk(salary).
  for (const candidate of [...fewThousand, ninety, million, billion]) {
    assert.equal(candidate.salaryNum, askNumK(candidate.salary));
    assert.equal(askNumK(compactAsk(candidate.salary)), candidate.salaryNum);
  }

  assert.equal(million.salaryNum, 2000);
  assert.equal(billion.salaryNum, 1_000_000);
  assert.ok(million.salaryNum > ninety.salaryNum);
  assert.ok(billion.salaryNum > million.salaryNum);
  for (const low of fewThousand) {
    assert.ok(million.salaryNum > low.salaryNum, `${million.salary} sorted with ${low.salary}`);
  }

  const ascending = [...fewThousand, ninety, million, billion].sort((a, b) => a.salaryNum - b.salaryNum);
  assert.deepEqual(
    ascending.map((c) => c.salary),
    ["$4,000", "$8,000", "$12,000", "$90k", "2 million", "$1 billion"],
  );
});

test("the grader copies a magnitude-word ask onto the hiring file and the inbox mis-ranks it", async () => {
  const { buildEvaluatorRequest, parseEvaluatorMessage } = await loadEvaluator();
  const ask = "2 million";
  const weights = {
    principal: 20,
    environment: 15,
    scope: 20,
    writing: 15,
    tenure: 15,
    local: 15,
  };
  const input: EvaluatorInput = {
    name: "Magnitude Applicant",
    resumeText: "Operations lead.",
    roles: [{ title: "Operations lead", company: "Lab", start: "2018", current: true }],
    answers: { [COMPENSATION_QUESTION]: ask },
    coverLetter: null,
    seat: {
      jobTitle: "Operations",
      seatStratum: "III",
      jdSummary: "Runs the desk.",
      categoryLabels: {
        principal: "Principal",
        environment: "Environment",
        scope: "Scope",
        writing: "Writing",
        tenure: "Tenure",
        local: "Local",
      },
    },
    weights,
  };

  const request = buildEvaluatorRequest(input);
  const user = request.messages[0]?.content;
  assert.equal(typeof user, "string");
  assert.match(user as string, /2 million/);

  const evaluation = parseEvaluatorMessage(
    {
      stop_reason: "end_turn",
      content: [
        {
          type: "text",
          text: JSON.stringify({
            categoryScores: weights,
            salaryAsk: ask,
            salaryValue: "rich for fit",
            answerGrades: [
              { question: COMPENSATION_QUESTION, verdict: "OWNED", note: "Stated compensation." },
            ],
          }),
        },
      ],
    } as Parameters<typeof parseEvaluatorMessage>[0],
    input,
  );
  assert.ok(evaluation);
  assert.equal(evaluation.heuristic, undefined);
  // run-score writes this field as evaluations.invest_head.payload.ask.
  assert.equal(evaluation.salaryAsk, ask);

  const filed = inboxCandidate(evaluation.salaryAsk ?? "");
  assert.equal(filed.salary, ask);
  assert.equal(filed.salaryNum, 2000);
  assert.equal(askNumK(compactAsk(filed.salary)), filed.salaryNum);
  assert.ok(filed.salaryNum > inboxCandidate("$12,000").salaryNum);
});
