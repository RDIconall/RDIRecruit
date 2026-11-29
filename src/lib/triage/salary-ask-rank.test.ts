/**
 * Salary column and salary sort must not drop a binding amount that an
 * applicant wrote only inside parentheses.
 *
 * The pool stores the grader's salaryAsk verbatim (evaluations.invest_head.ask),
 * then mapCandidate feeds that string to askNumK for the sort key and the grid
 * renders compactAsk, which is formatAsk. Both parsers delete every parenthetical
 * before they look for a number, so a low figure outside the parentheses (or no
 * figure outside them) becomes the column and the sort key.
 *
 * These assertions are the spec for the fix: they fail while that parser is in
 * place. A range still sorts by its low end. A parenthetical that the text marks
 * as excluded does not outrank the amount outside it. A bare year is not a salary.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import Module from "node:module";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import type { CandidateRow, CategoryKey, ScoreRow } from "../types";
import { buildSeatContext } from "../jobs/seat-context";
import type { EvaluatorInput } from "../scoring/evaluator";
import { compactAsk } from "@/components/triage/pool-shared";
import { askNumK, formatAsk } from "./format";
import { mapCandidate, type MapInput } from "./from-supabase";

/**
 * evaluator.ts imports grade-log.ts, which imports the `server-only` marker.
 * Next resolves that package's `react-server` export to an empty module on the
 * server (node_modules/server-only/package.json, empty.js). Node's test runner
 * does not set that condition, so point the marker at the same empty file
 * before the grader module loads. The empty file is the server build of
 * server-only@0.0.1; it does not change salary parsing.
 */
const nodeRequire = createRequire(pathToFileURL(path.join(process.cwd(), "package.json")));
const serverOnlyEmpty = path.join(path.dirname(nodeRequire.resolve("server-only")), "empty.js");
type ResolveFilename = (
  this: unknown,
  request: string,
  parent: NodeJS.Module | null | undefined,
  isMain: boolean,
  options?: { paths?: string[] },
) => string;
const moduleInternals = Module as unknown as { _resolveFilename: ResolveFilename };
const resolveFilename = moduleInternals._resolveFilename;
moduleInternals._resolveFilename = function (request, parent, isMain, options) {
  if (request === "server-only") return serverOnlyEmpty;
  return resolveFilename.call(this, request, parent, isMain, options);
};
const registerHooks = (Module as unknown as {
  registerHooks?: (hooks: {
    resolve: (
      specifier: string,
      context: object,
      next: (specifier: string, context: object) => { url: string },
    ) => { url: string; shortCircuit?: boolean };
  }) => void;
}).registerHooks;
registerHooks?.({
  resolve(specifier, context, next) {
    if (specifier === "server-only") {
      return { url: pathToFileURL(serverOnlyEmpty).href, shortCircuit: true };
    }
    return next(specifier, context);
  },
});

const COMPENSATION_QUESTION = "What compensation are you seeking?";

/** The attack string: a decoy outside, the binding amount only inside parentheses. */
const DECOY_ASK = "$90k (firm at $240,000)";
/** Binding amount with nothing parseable outside the parentheses. */
const PARENS_ONLY = "negotiable (firm at $240,000)";
/** Explicit range. Sort by the low end; do not treat it as "the higher number". */
const RANGE_ASK = "$145,000-$160,000";
/** The documented aside: the parenthetical is a range the candidate is excluding. */
const EXCLUDED_RANGE = "$112k (excluding $110-130k start range)";

const WEIGHTS: Record<CategoryKey, number> = {
  principal: 20,
  environment: 15,
  scope: 20,
  writing: 15,
  tenure: 15,
  local: 15,
};

const candidateRow: CandidateRow = {
  workable_id: "cand_salary",
  job_shortcode: "JOB1",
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

function score(): ScoreRow {
  return {
    id: "score_salary",
    candidate_id: candidateRow.workable_id,
    rubric_version: 1,
    category_scores: { principal: 0, environment: 0, scope: 0, writing: 0, tenure: 0, local: 0 },
    total: 80,
    salary_value: "justified",
    confidence: "high",
    model_version: "test",
    created_at: "2026-06-01T00:00:00.000Z",
  };
}

/** Same shape load.ts reads back from the latest invest_head payload.ask. */
function mapped(ask: string | null): ReturnType<typeof mapCandidate> {
  const input: MapInput = {
    candidate: candidateRow,
    score: score(),
    ro: null,
    overlay: null,
    application: { answers: null, cover_letter: null, parsed_experience: [] },
    narrative: [],
    evals: {
      invest: {
        complement: "technician",
        head: "Work off the desk",
        removes: "operational load",
        vector: "priced against the seat",
        summary: "Read from submitted materials.",
        ask,
      },
      dig: null,
      verification: null,
      roleReads: [],
      answerGrades: [],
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

function evaluatorInput(compensation: string): EvaluatorInput {
  return {
    name: "Applicant",
    resumeText: "Operations lead.",
    roles: [],
    answers: { [COMPENSATION_QUESTION]: compensation },
    coverLetter: null,
    seat: buildSeatContext({ shortcode: "JOB1", title: "Operations Associate" }),
    weights: WEIGHTS,
    method: "Evaluate the hiring signal only.",
  };
}

/**
 * Model JSON the grader returns. salaryAsk is the field run-score writes to
 * invest_head.ask with no further salary parsing. Here it is the applicant's
 * compensation wording, which the parser accepts unchanged.
 */
function graderMessage(salaryAsk: string) {
  const body = {
    categoryScores: { principal: 10, environment: 8, scope: 10, writing: 8, tenure: 8, local: 8 },
    summary: "Enough evidence to price the ask.",
    salaryValue: "justified",
    salaryAsk,
    answerGrades: [
      {
        question: COMPENSATION_QUESTION,
        verdict: "OWNED",
        note: "States a compensation figure.",
        present: [],
        kind: "screen",
      },
    ],
  };
  return {
    stop_reason: "end_turn" as const,
    content: [{ type: "text" as const, text: JSON.stringify(body), citations: null }],
  };
}

test("formatAsk keeps the higher non-range amount, including amounts written only in parentheses", () => {
  assert.equal(formatAsk(DECOY_ASK), "$240k");
  assert.equal(formatAsk(PARENS_ONLY), "$240k");
  assert.equal(formatAsk("(firm at $240,000)"), "$240k");
  assert.equal(formatAsk("(firm at $240,000) listed as $90k"), "$240k");
  assert.equal(formatAsk("$90k or $240k"), "$240k");
  assert.equal(formatAsk("joined in 2019 (firm at $240,000)"), "$240k");
});

test("askNumK uses that same number as the salary sort key", () => {
  assert.equal(askNumK(DECOY_ASK), 240);
  assert.equal(askNumK(PARENS_ONLY), 240);
  assert.equal(askNumK("(firm at $240,000)"), 240);
  assert.equal(askNumK("(firm at $240,000) listed as $90k"), 240);
  assert.equal(askNumK("$90k or $240k"), 240);
  assert.equal(askNumK("joined in 2019 (firm at $240,000)"), 240);
  assert.equal(askNumK(DECOY_ASK) > askNumK("$150k"), true);
});

test("an explicit range still sorts by its low end, and an excluded range stays excluded", () => {
  assert.equal(formatAsk(RANGE_ASK), "$145–160k");
  assert.equal(askNumK(RANGE_ASK), 145);
  assert.equal(formatAsk("$90k to $240k"), "$90–240k");
  assert.equal(askNumK("$90k to $240k"), 90);
  assert.equal(formatAsk("110-140k negotiable"), "$110–140k");
  assert.equal(askNumK("110-140k negotiable"), 110);
  assert.equal(formatAsk(EXCLUDED_RANGE), "$112k");
  assert.equal(askNumK(EXCLUDED_RANGE), 112);
});

test("a year is not a salary, and text with no amount stays missing", () => {
  assert.equal(formatAsk("$90k (see the 2019 offer letter)"), "$90k");
  assert.equal(askNumK("$90k (see the 2019 offer letter)"), 90);
  assert.equal(formatAsk("happy to discuss"), "—");
  assert.equal(askNumK("happy to discuss"), 0);
  assert.equal(formatAsk(null), "—");
  assert.equal(askNumK(null), 0);
});

test("the pool grid's compact label is the same number as the sort key", () => {
  // pool-table.tsx and pool-board.tsx both render compactAsk(candidate.salary)
  // and the Ask column sorts on candidate.salaryNum. compactAsk is formatAsk.
  assert.equal(compactAsk, formatAsk);
  for (const raw of [DECOY_ASK, PARENS_ONLY, "(firm at $240,000)", "$90k or $240k"]) {
    const view = mapped(raw);
    assert.equal(view.salary, raw);
    assert.equal(compactAsk(view.salary), "$240k");
    assert.equal(view.salaryNum, 240);
  }

  const hidden = mapped(DECOY_ASK);
  const plain = mapped("$150k");
  assert.equal(hidden.salaryNum > plain.salaryNum, true);
  assert.equal(compactAsk(plain.salary), "$150k");
});

test("a parenthetical-only ask is not treated as missing on the pool row", () => {
  const view = mapped(PARENS_ONLY);
  assert.equal(view.salary, PARENS_ONLY);
  assert.notEqual(compactAsk(view.salary), "—");
  assert.equal(compactAsk(view.salary), "$240k");
  assert.notEqual(view.salaryNum, 0);
  assert.equal(view.salaryNum, 240);
});

test("applicant compensation reaches the grader prompt, and a stored ask that keeps that wording is mis-ranked", async () => {
  const { buildEvaluatorRequest, parseEvaluatorMessage } = await import("../scoring/evaluator");
  const request = buildEvaluatorRequest(evaluatorInput(DECOY_ASK));
  const message = request.messages[0];
  assert.ok(message);
  assert.equal(typeof message.content, "string");
  const prompt = message.content as string;
  assert.match(prompt, /APPLICATION ANSWERS/);
  assert.match(prompt, /firm at \$240,000/);
  assert.match(prompt, /\$90k/);

  const evaluation = parseEvaluatorMessage(graderMessage(DECOY_ASK), evaluatorInput(DECOY_ASK));
  assert.ok(evaluation);
  assert.equal(evaluation.salaryAsk, DECOY_ASK);

  // run-score.ts writes evaluation.salaryAsk onto invest_head.payload.ask.
  // load.ts reads that payload back as evals.invest.ask. Nothing between those
  // two rewrites the string; mapCandidate is what the pool renders.
  const view = mapped(evaluation.salaryAsk);
  assert.equal(view.salary, DECOY_ASK);
  assert.equal(compactAsk(view.salary), "$240k");
  assert.equal(view.salaryNum, 240);

  const onlyInParens = parseEvaluatorMessage(graderMessage(PARENS_ONLY), evaluatorInput(PARENS_ONLY));
  assert.ok(onlyInParens);
  assert.equal(onlyInParens.salaryAsk, PARENS_ONLY);
  const blankLooking = mapped(onlyInParens.salaryAsk);
  assert.equal(compactAsk(blankLooking.salary), "$240k");
  assert.equal(blankLooking.salaryNum, 240);
});
