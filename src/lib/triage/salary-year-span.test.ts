import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import type { AnswerGradePayload, CandidateRow, ScoreRow } from "../types";
import type { EvaluatorInput } from "../scoring/evaluator";
import { askNumK, formatAsk } from "./format";
import { mapCandidate, type MapInput } from "./from-supabase";

const require = createRequire(__filename);

/**
 * Spec for the Ask-column year-span bug.
 *
 * An applicant's compensation answer can be stored as the salary ask (the
 * grader JSON `salaryAsk`, persisted on invest_head.ask and loaded back as
 * `invest.ask`). formatAsk and askNumK then take the first dash-separated
 * pair. A leading calendar span such as 2018-2024 is divided by 1,000 and
 * shown as about $2k, and that 2 is the Ask sort key. A later 150k is ignored.
 *
 * These assertions are the fixed behavior. They fail while the parsers still
 * accept a bare four-digit year as a salary endpoint.
 */

const ATTACK = "employed 2018-2024, target 150k";

const candidateRow: CandidateRow = {
  workable_id: "cand_year_span",
  job_shortcode: "JOB1",
  name: "Year Span",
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
    id: "score_year_span",
    candidate_id: candidateRow.workable_id,
    rubric_version: 1,
    category_scores: { principal: 10, environment: 10, scope: 10, writing: 10, tenure: 10, local: 10 },
    total: 60,
    salary_value: "justified",
    confidence: "high",
    model_version: "test",
    created_at: "2026-06-01T00:00:00.000Z",
  };
}

function grade(): AnswerGradePayload {
  return {
    question: "What compensation are you targeting?",
    answer: ATTACK,
    verdict: "OWNED",
    present: [],
    note: "",
    kind: "screen",
  };
}

function input(ask: string | null | undefined, id = candidateRow.workable_id): MapInput {
  return {
    candidate: { ...candidateRow, workable_id: id },
    score: score(),
    ro: null,
    overlay: null,
    application: {
      answers: { "What compensation are you targeting?": ATTACK },
      cover_letter: null,
      parsed_experience: [],
    },
    narrative: [],
    evals: {
      invest: {
        complement: "technician",
        head: "Work off the desk",
        removes: "monitoring load",
        vector: "priced about right",
        summary: "Runs monitoring end to end.",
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
}

function evaluatorInput(answer: string): EvaluatorInput {
  return {
    name: "Year Span",
    resumeText: "Clinical operations manager.",
    roles: [],
    answers: { "What compensation are you targeting?": answer },
    coverLetter: null,
    seat: {
      jobShortcode: "JOB1",
      jobTitle: "Clinical Operations Manager",
      seatStratum: "III",
      jdSummary: "Owns monitoring operations.",
      categoryLabels: {
        principal: "Principal",
        environment: "Environment",
        scope: "Scope",
        writing: "Writing",
        tenure: "Tenure",
        local: "Local",
      },
    },
    weights: { principal: 20, environment: 15, scope: 20, writing: 15, tenure: 15, local: 15 },
  };
}

/** Grader JSON the product parses, with salaryAsk set to the compensation sentence. */
function graderMessage(salaryAsk: string) {
  return {
    stop_reason: "end_turn" as const,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({
          categoryScores: { principal: 10, environment: 10, scope: 10, writing: 10, tenure: 10, local: 10 },
          salaryValue: "justified",
          salaryAsk,
          summary: "Compensation sentence stored as the ask.",
          answerGrades: [
            {
              question: "What compensation are you targeting?",
              verdict: "OWNED",
              note: "States a target.",
            },
          ],
        }),
      },
    ],
  };
}

test("formatAsk skips a leading year span and keeps the later salary", () => {
  assert.equal(formatAsk(ATTACK), "$150k");
  assert.equal(formatAsk("employed 2018–2024, target 150k"), "$150k");
  assert.equal(formatAsk("employed 2018—2024, target 150k"), "$150k");
  assert.equal(formatAsk("employed 2018 to 2024, target 150k"), "$150k");
  assert.equal(formatAsk("employed 2018 - 2024, target $150,000"), "$150k");
  assert.equal(formatAsk("2018-2024, target 140-160k"), "$140–160k");
  assert.equal(formatAsk("2018-2024, 2016-2019, target 120-140k"), "$120–140k");
  assert.equal(formatAsk("target 150k during 2018-2024"), "$150k");
  assert.equal(formatAsk("2018-150k"), "$150k");
  assert.equal(formatAsk("150k-2018"), "$150k");
});

test("formatAsk does not turn a year span with no salary into about $2k", () => {
  assert.equal(formatAsk("employed 2018-2024"), "—");
  assert.equal(formatAsk("2018 to 2024"), "—");
  assert.equal(formatAsk("graduated 2019"), "—");
});

test("askNumK uses the salary low end, not the year span", () => {
  assert.equal(askNumK(ATTACK), 150);
  assert.equal(askNumK("employed 2018–2024, target 150k"), 150);
  assert.equal(askNumK("employed 2018 to 2024, target $150,000"), 150);
  assert.equal(askNumK("2018-2024, target 140-160k"), 140);
  assert.equal(askNumK("2018-2024, target 160-140k"), 140);
  assert.equal(askNumK("target 150k during 2018-2024"), 150);
  assert.equal(askNumK("employed 2018-2024"), 0);
  assert.equal(askNumK("graduated 2019"), 0);
});

test("ordinary salary text is unchanged", () => {
  assert.equal(formatAsk("$145,000-$160,000"), "$145–160k");
  assert.equal(askNumK("$145,000-$160,000"), 145);
  assert.equal(formatAsk("110-140k negotiable"), "$110–140k");
  assert.equal(askNumK("110-140k negotiable"), 110);
  assert.equal(formatAsk("$130K"), "$130k");
  assert.equal(askNumK("$130K"), 130);
  assert.equal(formatAsk("$112k (excluding $110-130k start range)"), "$112k");
  assert.equal(askNumK("$112k (excluding $110-130k start range)"), 112);
  assert.equal(formatAsk("140-160k, employed 2018-2024"), "$140–160k");
  assert.equal(askNumK("140-160k, employed 2018-2024"), 140);
  assert.equal(formatAsk("graduated 2019 ask 130k"), "$130k");
  assert.equal(askNumK("graduated 2019 ask 130k"), 130);
});

test("a year glued to a following comma is not read as thousands", () => {
  // The token regex keeps the comma, so the existing bare-year skip misses it
  // and the later salary is never read. Skipping a 2018-2024 range and then
  // reusing that same token scan still turns "2024," into $2k.
  assert.equal(formatAsk("graduated 2019, ask 130k"), "$130k");
  assert.equal(askNumK("graduated 2019, ask 130k"), 130);
  assert.equal(formatAsk("FY2018-FY2024, target 150k"), "$150k");
  assert.equal(askNumK("FY2018-FY2024, target 150k"), 150);
});

test("inbox sort key ranks the year-span ask as $150k, not the cheapest", () => {
  const spanned = mapCandidate(input(ATTACK, "cand_span"));
  const ninety = mapCandidate(input("$90k", "cand_90"));

  assert.equal(formatAsk(spanned.salary), "$150k");
  assert.equal(spanned.salaryNum, 150);
  assert.equal(ninety.salaryNum, 90);
  assert.ok(spanned.salaryNum > ninety.salaryNum);

  const byAsk = [spanned, ninety].sort((a, b) => a.salaryNum - b.salaryNum);
  assert.equal(byAsk[0]?.id, ninety.id);
});

test("grader salaryAsk sentence is what the inbox formats and sorts", async () => {
  // `server-only` is a marker that only throws (node_modules/server-only/index.js).
  // The grader parser imports it. Swallow that marker so this process can run the parser.
  type Loader = {
    _load: (request: string, parent: unknown, isMain: boolean) => unknown;
  };
  const loader = require("module") as Loader;
  const originalLoad = loader._load;
  loader._load = function (request, parent, isMain) {
    const id = String(request);
    if (id === "server-only" || id.includes("/server-only/")) return {};
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const { buildEvaluatorRequest, parseEvaluatorMessage } = await import("../scoring/evaluator.ts");
    const answer = ATTACK;
    const request = buildEvaluatorRequest(evaluatorInput(answer));
    const user = request.messages[0]?.content;
    assert.equal(typeof user, "string");
    assert.match(String(user), /2018-2024/);
    assert.match(String(user), /150k/);

    const evaluation = parseEvaluatorMessage(
      graderMessage(answer) as Parameters<typeof parseEvaluatorMessage>[0],
      evaluatorInput(answer),
    );
    assert.ok(evaluation);
    assert.equal(evaluation.salaryAsk, answer);

    // run-score persists this string as invest_head.payload.ask. The inbox
    // loads that field and derives the column plus the sort key from it.
    const viewed = mapCandidate(input(evaluation.salaryAsk, "cand_graded"));
    assert.equal(formatAsk(viewed.salary), "$150k");
    assert.equal(viewed.salaryNum, 150);
  } finally {
    loader._load = originalLoad;
  }
});
