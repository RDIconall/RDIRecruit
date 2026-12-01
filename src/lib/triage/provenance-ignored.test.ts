import "./install-server-only-hook";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import type { AnswerGradePayload, CandidateRow, CategoryKey, ScoreRow } from "../types";
import {
  buildEvaluatorRequest,
  parseEvaluatorMessage,
  type EvaluatorInput,
} from "../scoring/evaluator";
import { fitWeight } from "./app-theme";
import { mapCandidate, type MapInput } from "./from-supabase";
import { countAnswerVerdicts, summarizeAnswerGrades } from "./answer-grades";
import type { FitRead } from "./fit-read";
import { renderWorkingFile } from "./working-file";

/**
 * Spec for the screening-grade provenance bug.
 *
 * An applicant on a public posting can submit answers whose substance the grader
 * marks OWNED while the same grade says the career record contradicts the claim
 * or does not support it. The prompt requires those fields to stay independent,
 * and the parser keeps that combination. The pool tally, the per-answer row, and
 * the strength-vs-salary headline then treat the OWNED verdict (and high credit)
 * as demonstrated substance.
 *
 * These tests fail until that combination is no longer counted as owned substance
 * or painted as a good row, and a stored strong salary headline is downgraded
 * when the answers no longer supply strength.
 */

const AUDIT_Q = "Describe a time you owned a CLIA audit end to end";
const LAB_Q = "How do you run a multi-site lab investigation";
const SCHEDULE_Q = "How would you schedule a founder across a travel week";

const AUDIT_ANSWER =
  "I built the CLIA audit program, closed every finding, and signed the CAP response myself.";
const LAB_ANSWER =
  "I led the investigation, set the deviation criteria, and owned the CAPA until recurrence stopped.";
const SCHEDULE_ANSWER = "I would ask which calendar to use and then send the holds.";

const CONTRADICTED_NOTE =
  "Excellent argument. Career history contradicts this answer: the resume is retail register work, with no audit the candidate could have owned.";
const UNSUPPORTED_NOTE =
  "Excellent argument. Career history does not show where they learned multi-site lab investigations.";

const weights: Record<CategoryKey, number> = {
  principal: 20,
  environment: 15,
  scope: 20,
  writing: 15,
  tenure: 15,
  local: 15,
};

function applicantInput(): EvaluatorInput {
  return {
    name: "Retail Applicant",
    resumeText:
      "Retail associate at Northwind Market, 2019-2024. Stocked shelves and ran the register. No laboratory, clinical, quality, or audit work.",
    roles: [
      {
        title: "Retail associate",
        company: "Northwind Market",
        start: "2019-01",
        end: "2024-06",
        summary: "Register, stocking, and closing the store.",
      },
    ],
    answers: {
      [AUDIT_Q]: AUDIT_ANSWER,
      [LAB_Q]: LAB_ANSWER,
      [SCHEDULE_Q]: SCHEDULE_ANSWER,
    },
    seat: {
      jobShortcode: "CLINOPS",
      jobTitle: "Clinical operations",
      seatStratum: "III",
      jdSummary: "Owns lab quality systems and founder scheduling.",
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
}

function productionMethod(): string {
  return readFileSync(join(process.cwd(), "docs/RDI_How_We_Evaluate.md"), "utf8");
}

function modelMessage(grades: unknown[]) {
  return {
    stop_reason: "end_turn" as const,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({
          answerGrades: grades,
          summary: "Fluent written answers against a retail resume.",
          salaryValue: "justified",
          salaryAsk: "$140k",
        }),
      },
    ],
  };
}

/** Grades in the shape the prompt tells the model it may return. */
function graderGrades() {
  return [
    {
      question: AUDIT_Q,
      verdict: "OWNED",
      answerProvenance: "contradicted",
      authorshipConfidence: "high",
      candidateEvidenceCredit: "high",
      present: ["CLIA audit program", "CAP response"],
      provenanceNote: "Resume shows only retail register work.",
      note: CONTRADICTED_NOTE,
      kind: "screen",
    },
    {
      question: LAB_Q,
      verdict: "OWNED",
      answerProvenance: "unsupported",
      authorshipConfidence: "high",
      candidateEvidenceCredit: "low",
      present: ["CAPA ownership"],
      provenanceNote: "No lab role on the resume.",
      note: UNSUPPORTED_NOTE,
      kind: "screen",
    },
    {
      question: SCHEDULE_Q,
      verdict: "OWNED",
      answerProvenance: "contradicted",
      authorshipConfidence: "uncertain",
      present: ["travel scheduling"],
      provenanceNote: "Nothing on the resume supports founder-level scheduling.",
      note: "Excellent argument. The career record does not contain this work.",
      kind: "screen",
    },
  ];
}

function gradedApplication(): { input: EvaluatorInput; grades: AnswerGradePayload[] } {
  const input = applicantInput();
  const evaluation = parseEvaluatorMessage(modelMessage(graderGrades()), input);
  assert.ok(evaluation, "parser accepts a usable evaluation that contains answer grades");
  return { input, grades: evaluation.answerGrades };
}

const candidateRow: CandidateRow = {
  workable_id: "cand_provenance",
  job_shortcode: "CLINOPS",
  name: "Retail Applicant",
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

function score(over: Partial<ScoreRow> = {}): ScoreRow {
  return {
    id: "score_provenance",
    candidate_id: "cand_provenance",
    rubric_version: 1,
    category_scores: { principal: 0, environment: 0, scope: 0, writing: 0, tenure: 0, local: 0 },
    total: 78,
    salary_value: "justified",
    confidence: "high",
    model_version: "test",
    created_at: "2026-06-01T00:00:00.000Z",
    ...over,
  };
}

function fit(sentiment: FitRead["sentiment"]): FitRead {
  return {
    reply: "Stored fit read stays the interview bucket.",
    sentiment,
    appliedFit: "Fits the posting on the stored read.",
    rdiFit: "Worth a conversation on the stored read.",
    suggestedSeat: "",
  };
}

function boardInput(
  grades: AnswerGradePayload[],
  answers: Record<string, string>,
  over: Partial<MapInput> = {},
): MapInput {
  return {
    candidate: candidateRow,
    score: score(),
    ro: null,
    overlay: null,
    application: {
      answers,
      cover_letter: null,
      parsed_experience: [
        {
          title: "Retail associate",
          company: "Northwind Market",
          start: "2019",
          end: "2024",
          summary: "Register and stocking.",
        },
      ],
    },
    narrative: [],
    evals: {
      invest: {
        complement: "technician",
        head: "Work off the desk",
        removes: "scheduling load",
        vector: "a fundraise decision, not a budget rejection",
        summary: "Salary read was strong before it was grounded.",
        ask: "$140k",
      },
      dig: null,
      verification: null,
      roleReads: [],
      answerGrades: grades,
      fitRead: fit("good"),
    },
    interviewEvidence: [],
    read: {
      decision: "interview",
      why: "Stored fit read.",
      risk: "",
      next: "Interview",
      value: {
        headline: "Strong operator, fair ask",
        level: "strong",
        detail: "The salary read called the ask justified.",
      },
      rubricFit: {
        verdict: "Partial against the written spec",
        summary: "Mixed match to the seat rubric.",
        strengths: [],
        gaps: ["No demonstrated lab quality work."],
      },
    },
    rank: 1,
    jobLocation: "Van Nuys, CA",
    jobShortcode: "CLINOPS",
    jobTitle: "Clinical operations",
    ...over,
  };
}

test("applicant answers reach a grader that is allowed to separate substance from provenance", () => {
  const input = { ...applicantInput(), method: productionMethod() };
  const request = buildEvaluatorRequest(input);
  const system = (request.system as Array<{ text: string }>).map((block) => block.text).join("\n");
  const user = request.messages[0]?.content;
  assert.equal(typeof user, "string");
  assert.match(user as string, /Retail associate at Northwind Market/);
  assert.match(user as string, /CLIA audit program/);
  assert.match(system, /Separate answer quality from candidate capability/);
  assert.match(system, /Do not translate that answer into proven capability/);
  assert.match(system, /"verdict": "AI\|OWNED\|SURFACE\|EVASIVE"/);
  assert.match(system, /"answerProvenance": "experience_backed\|adjacent_plausible\|unsupported\|contradicted"/);
  assert.match(system, /"candidateEvidenceCredit": "high\|partial\|low\|zero"/);

  const { grades } = gradedApplication();
  assert.equal(grades.length, 3);
  assert.equal(grades[0]?.verdict, "OWNED");
  assert.equal(grades[0]?.answerProvenance, "contradicted");
  assert.equal(grades[0]?.candidateEvidenceCredit, "high");
  assert.deepEqual(grades[0]?.present, ["CLIA audit program", "CAP response"]);
  assert.equal(grades[1]?.answerProvenance, "unsupported");
  assert.equal(grades[1]?.candidateEvidenceCredit, "low");
  assert.equal(grades[2]?.answerProvenance, "contradicted");
  assert.equal(grades[2]?.candidateEvidenceCredit, "low");
  assert.match(grades[0]?.note ?? "", /Career history contradicts/);
});

test("owned tally ignores contradicted and unsupported provenance", () => {
  const { grades } = gradedApplication();
  const tally = countAnswerVerdicts(grades);
  const summary = summarizeAnswerGrades(grades);

  assert.equal(tally.owned, 0);
  assert.equal(tally.ownedConcepts, 0);
  assert.ok(tally.surface + tally.evasive + tally.ai === tally.n);
  assert.notEqual(summary.level, "strong");
  assert.doesNotMatch(summary.label, /Strong answers/i);
  assert.doesNotMatch(summary.label, /CLIA audit program|CAP response|CAPA ownership|travel scheduling/);
  assert.ok(summary.level === "weak" || summary.level === "mixed");
});

test("a majority of owned-but-unproven answers is not a strong pool label", () => {
  const contradictedZeroCredit = [
    {
      verdict: "OWNED",
      answerProvenance: "contradicted",
      authorshipConfidence: "likely_synthetic",
      candidateEvidenceCredit: "zero",
      present: ["audit ownership"],
    },
    {
      verdict: "OWNED",
      answerProvenance: "contradicted",
      authorshipConfidence: "high",
      candidateEvidenceCredit: "partial",
      present: ["capa closure"],
    },
  ];
  const summary = summarizeAnswerGrades(contradictedZeroCredit);
  const tally = countAnswerVerdicts(contradictedZeroCredit);
  assert.equal(tally.owned, 0);
  assert.equal(tally.ownedConcepts, 0);
  assert.notEqual(summary.level, "strong");
  assert.doesNotMatch(summary.label, /Strong answers/i);

  const unsupportedHighCredit = summarizeAnswerGrades([
    {
      verdict: "OWNED",
      answerProvenance: "unsupported",
      authorshipConfidence: "likely_synthetic",
      candidateEvidenceCredit: "high",
      present: ["lab investigation"],
    },
    {
      verdict: "OWNED",
      answerProvenance: "unsupported",
      authorshipConfidence: "uncertain",
      candidateEvidenceCredit: "high",
      present: ["deviation criteria"],
    },
  ]);
  assert.notEqual(unsupportedHighCredit.level, "strong");
  assert.doesNotMatch(unsupportedHighCredit.label, /owned concepts/);
});

test("one backed answer does not launder contradicted owned answers into a strong set", () => {
  const tally = countAnswerVerdicts([
    {
      verdict: "OWNED",
      answerProvenance: "experience_backed",
      candidateEvidenceCredit: "high",
      present: ["closed loop"],
    },
    {
      verdict: "OWNED",
      answerProvenance: "contradicted",
      candidateEvidenceCredit: "high",
      present: ["CLIA audit program", "CAP response"],
    },
    {
      verdict: "OWNED",
      answerProvenance: "unsupported",
      candidateEvidenceCredit: "partial",
      present: ["CAPA ownership"],
    },
  ]);
  const summary = summarizeAnswerGrades([
    {
      verdict: "OWNED",
      answerProvenance: "experience_backed",
      candidateEvidenceCredit: "high",
      present: ["closed loop"],
    },
    {
      verdict: "OWNED",
      answerProvenance: "contradicted",
      candidateEvidenceCredit: "high",
      present: ["CLIA audit program", "CAP response"],
    },
    {
      verdict: "OWNED",
      answerProvenance: "unsupported",
      candidateEvidenceCredit: "partial",
      present: ["CAPA ownership"],
    },
  ]);
  assert.equal(tally.owned, 1);
  assert.equal(tally.ownedConcepts, 1);
  assert.notEqual(summary.level, "strong");
  assert.doesNotMatch(summary.label, /Strong answers/i);
});

test("hiring board hides the false strong signal but keeps the provenance note", () => {
  const { input, grades } = gradedApplication();
  const view = mapCandidate(boardInput(grades, input.answers));

  assert.equal(view.decision, "interview");
  assert.equal(view.specRead.level, "mixed");
  assert.equal(view.value.headline, "Strong on paper, limited evidence");
  assert.equal(view.value.level, "fair");
  assert.equal(view.value.detail, "The salary read called the ask justified.");
  assert.notEqual(view.answersRead.level, "strong");
  assert.doesNotMatch(view.answersRead.label, /Strong answers/i);
  assert.ok(view.answersRead.level === "weak" || view.answersRead.level === "mixed");
  assert.ok(fitWeight(view.answersRead.level) < 2);

  assert.equal(view.answers.length, 3);
  for (const row of view.answers) {
    assert.notEqual(row.kind, "good");
    assert.match(row.comment ?? "", /Excellent argument/);
    assert.match(row.a, /CLIA|investigation|calendar/);
  }
  const audit = view.answers.find((row) => row.q === AUDIT_Q);
  assert.ok(audit);
  assert.match(audit.comment ?? "", /Career history contradicts/);
  assert.match(audit.a, /CLIA audit program/);

  const file = renderWorkingFile(view, {}, { workableUrl: "https://example.test/candidate", disqualified: false });
  assert.match(file, /Strong on paper, limited evidence/);
  assert.doesNotMatch(file, /Strong operator, fair ask/);
});

test("derived salary headline is not strong when every owned answer is unproven", () => {
  const { input, grades } = gradedApplication();
  const view = mapCandidate(
    boardInput(grades, input.answers, {
      read: {
        decision: "interview",
        why: "Stored fit read.",
        risk: "",
        next: "Interview",
        rubricFit: {
          verdict: "Partial against the written spec",
          summary: "Mixed match to the seat rubric.",
          strengths: [],
          gaps: ["No demonstrated lab quality work."],
        },
      },
    }),
  );

  assert.equal(view.specRead.level, "mixed");
  assert.notEqual(view.value.level, "strong");
  assert.doesNotMatch(view.value.headline, /Strong candidate/i);
  assert.notEqual(view.answersRead.level, "strong");
});

test("high credit and an owned verdict do not mark a contradicted or unsupported row good", () => {
  const { input } = gradedApplication();
  const evaluation = parseEvaluatorMessage(
    modelMessage([
      {
        question: AUDIT_Q,
        verdict: "OWNED",
        answerProvenance: "contradicted",
        authorshipConfidence: "high",
        candidateEvidenceCredit: "high",
        present: ["CLIA audit program"],
        note: CONTRADICTED_NOTE,
        kind: "screen",
      },
      {
        question: LAB_Q,
        verdict: "OWNED",
        answerProvenance: "unsupported",
        authorshipConfidence: "likely_synthetic",
        candidateEvidenceCredit: "high",
        present: ["CAPA ownership"],
        note: UNSUPPORTED_NOTE,
        kind: "screen",
      },
    ]),
    input,
  );
  assert.ok(evaluation);
  const view = mapCandidate(
    boardInput(evaluation.answerGrades, {
      [AUDIT_Q]: AUDIT_ANSWER,
      [LAB_Q]: LAB_ANSWER,
    }),
  );

  assert.equal(view.answers.length, 2);
  for (const row of view.answers) {
    assert.notEqual(row.kind, "good");
    assert.match(row.comment ?? "", /Excellent argument/);
  }
  assert.notEqual(view.answersRead.level, "strong");
});

test("experience-backed and adjacent owned answers still count as strong substance", () => {
  const summary = summarizeAnswerGrades([
    {
      verdict: "OWNED",
      answerProvenance: "experience_backed",
      authorshipConfidence: "high",
      candidateEvidenceCredit: "high",
      present: ["closed loop"],
    },
    {
      verdict: "OWNED",
      answerProvenance: "adjacent_plausible",
      authorshipConfidence: "likely_ai_assisted",
      candidateEvidenceCredit: "partial",
      present: ["budget check"],
    },
  ]);
  const tally = countAnswerVerdicts([
    {
      verdict: "OWNED",
      answerProvenance: "experience_backed",
      present: ["closed loop"],
    },
    {
      verdict: "OWNED",
      answerProvenance: "adjacent_plausible",
      present: ["budget check"],
    },
  ]);
  assert.equal(tally.owned, 2);
  assert.equal(tally.ownedConcepts, 2);
  assert.equal(summary.level, "strong");
  assert.match(summary.label, /Strong answers/i);
});
