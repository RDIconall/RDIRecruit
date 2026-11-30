/**
 * Screening answers an applicant types on a public Workable posting are stored
 * verbatim and then classified by refusedToAnswerFrom / looksRefused.
 *
 * A blank answer is a short placeholder after normalization: an exact token
 * ("see resume", "n/a", "-") OR the same stem with extra courtesy words
 * ("not applicable", "see resume thanks", "n/a thanks"). At least half of the
 * answers on the file must look blank before the file is flagged.
 *
 * These tests fail while an exact-list match lets the extra-word forms through.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AnswerGradePayload, CandidateRow, ScoreRow } from "../types";
import { refusedToAnswerFrom, mapCandidate, type MapInput } from "./from-supabase";

const candidateRow: CandidateRow = {
  workable_id: "cand_blank",
  job_shortcode: "JOB1",
  name: "Placeholder Applicant",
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

function score(total: number): ScoreRow {
  return {
    id: "score_blank",
    candidate_id: "cand_blank",
    rubric_version: 1,
    category_scores: { principal: 0, environment: 0, scope: 0, writing: 0, tenure: 0, local: 0 },
    total,
    salary_value: "justified",
    confidence: "high",
    model_version: "test",
    created_at: "2026-06-01T00:00:00.000Z",
  };
}

function ownedGrade(question: string, answer: string): AnswerGradePayload {
  return {
    question,
    answer,
    verdict: "OWNED",
    present: ["deviation logging"],
    note: "Graded as owned.",
    kind: "screen",
  };
}

const REAL_ANSWER =
  "I built the accessioning SOP and led the deviation review for the BSL-2 lab before the next monitoring visit.";

/** Phrases a non-answer uses. Exact-list matching keeps every one of these. */
const INEXACT_PLACEHOLDERS = [
  "not applicable",
  "Not Applicable!",
  "see resume thanks",
  "See resume, thanks.",
  "see cv please",
  "n/a thanks",
  "no comment really",
  "none provided",
  "skip this",
] as const;

function answersRecord(values: string[]): Record<string, string> {
  return Object.fromEntries(values.map((answer, i) => [`Screening question ${i + 1}?`, answer]));
}

function input(over: Partial<MapInput> = {}): MapInput {
  const base = inputBase();
  return {
    ...base,
    ...over,
    evals: over.evals ?? base.evals,
    application: over.application === undefined ? base.application : over.application,
    read: over.read === undefined ? base.read : over.read,
  };
}

function inputBase(): MapInput {
  const questions = ["Screening question 1?", "Screening question 2?", "Screening question 3?"];
  const placeholders = ["see resume thanks", "not applicable", "n/a thanks"];
  return {
    candidate: candidateRow,
    score: score(88),
    ro: null,
    overlay: null,
    application: {
      answers: answersRecord(placeholders),
      cover_letter: "A real cover letter.",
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
        ask: "$120k",
      },
      dig: null,
      verification: null,
      roleReads: [],
      answerGrades: questions.map((q, i) => ownedGrade(q, placeholders[i]!)),
      fitRead: {
        reply: "Owned the BSL-2 stand-up.",
        sentiment: "good",
        appliedFit: "Fits this posting.",
        rdiFit: "We would want them in the building.",
        suggestedSeat: "",
      },
    },
    interviewEvidence: [],
    read: {
      decision: "interview",
      why: "Strong operator.",
      risk: "",
      next: "Interview",
      value: {
        headline: "Strong operator, fair ask",
        level: "strong",
        detail: "Clears the seat against a justified ask.",
      },
      rubricFit: {
        verdict: "Strong fit",
        summary: "Direct match to the seat.",
        strengths: ["lab"],
        gaps: [],
      },
    },
    rank: 1,
    jobLocation: "Van Nuys, CA",
    jobShortcode: "JOB1",
  };
}

test("exact placeholders already count as blank", () => {
  for (const phrase of ["see resume", "n/a", "N/A.", "-", "  ", "see cv"]) {
    assert.equal(
      refusedToAnswerFrom({ answers: { "Why this role?": phrase }, cover_letter: null }, []),
      true,
      phrase,
    );
  }
});

test("a short placeholder stem with extra words counts as blank", () => {
  for (const phrase of INEXACT_PLACEHOLDERS) {
    assert.equal(
      refusedToAnswerFrom({ answers: answersRecord([phrase]), cover_letter: null }, []),
      true,
      phrase,
    );
  }
});

test("a substantive answer is not a blank placeholder", () => {
  assert.equal(
    refusedToAnswerFrom({ answers: answersRecord([REAL_ANSWER]), cover_letter: null }, []),
    false,
  );
  // The words appear inside a real answer; that is not a skipped question.
  assert.equal(
    refusedToAnswerFrom(
      {
        answers: answersRecord([
          "The pediatric arm was outside the protocol, so I wrote a separate plan and led the review.",
        ]),
        cover_letter: null,
      },
      [],
    ),
    false,
  );
});

test("the file flag still requires at least half the answers to be blank", () => {
  const oneOfFour = ["not applicable", REAL_ANSWER, REAL_ANSWER, REAL_ANSWER];
  assert.equal(
    refusedToAnswerFrom({ answers: answersRecord(oneOfFour), cover_letter: null }, []),
    false,
  );

  const twoOfFour = ["see resume thanks", "n/a thanks", REAL_ANSWER, REAL_ANSWER];
  assert.equal(
    refusedToAnswerFrom({ answers: answersRecord(twoOfFour), cover_letter: null }, []),
    true,
  );
});

test("grade text is checked when the application has no stored answer strings", () => {
  const grades = [
    ownedGrade("Why this role?", "see resume thanks"),
    ownedGrade("Work authorization?", "not applicable"),
    ownedGrade("Salary?", REAL_ANSWER),
  ];
  // One of three is not half.
  assert.equal(refusedToAnswerFrom({ answers: null, cover_letter: null }, grades.slice(0, 1).concat(grades[2]!, grades[2]!)), false);
  // Two of three placeholder stems are half.
  assert.equal(refusedToAnswerFrom(null, grades), true);
  assert.equal(refusedToAnswerFrom({ answers: {}, cover_letter: null }, grades), true);
});

test("inexact placeholders raise the refused warning, force Blank, and downgrade a strong value", () => {
  const view = mapCandidate(input());

  assert.equal(view.refusedToAnswer, true);
  assert.ok(
    view.redFlags.some((f) => f.flag === "Refused to answer"),
    "expected a Refused to answer red flag",
  );
  assert.equal(view.answersRead.label, "Blank");
  assert.equal(view.answersRead.level, "weak");
  assert.equal(view.value.level, "fair");
  assert.equal(view.value.headline, "Strong on paper, limited evidence");
  assert.match(view.caveat ?? "", /real answers|dash-filled|left blank/i);
});

test("exact dashes already downgrade the same strong file", () => {
  const questions = ["Screening question 1?", "Screening question 2?", "Screening question 3?"];
  const view = mapCandidate(
    input({
      application: {
        answers: Object.fromEntries(questions.map((q) => [q, "—"])),
        cover_letter: "A real cover letter.",
        parsed_experience: [],
      },
      evals: {
        ...input().evals,
        answerGrades: questions.map((q) => ownedGrade(q, "—")),
      },
    }),
  );
  assert.equal(view.refusedToAnswer, true);
  assert.equal(view.answersRead.label, "Blank");
  assert.equal(view.answersRead.level, "weak");
  assert.equal(view.value.headline, "Strong on paper, limited evidence");
  assert.equal(view.value.level, "fair");
});

test("below half, a strong value and the answers column stay as graded", () => {
  const questions = ["Screening question 1?", "Screening question 2?", "Screening question 3?", "Screening question 4?"];
  const values = ["not applicable", REAL_ANSWER, REAL_ANSWER, REAL_ANSWER];
  const view = mapCandidate(
    input({
      application: {
        answers: Object.fromEntries(questions.map((q, i) => [q, values[i]!])),
        cover_letter: "A real cover letter.",
        parsed_experience: [],
      },
      evals: {
        ...input().evals,
        answerGrades: questions.map((q, i) => ownedGrade(q, values[i]!)),
      },
    }),
  );
  assert.equal(view.refusedToAnswer, false);
  assert.equal(
    view.redFlags.some((f) => f.flag === "Refused to answer"),
    false,
  );
  assert.notEqual(view.answersRead.label, "Blank");
  assert.equal(view.answersRead.level, "strong");
  assert.equal(view.value.level, "strong");
  assert.equal(view.value.headline, "Strong operator, fair ask");
});

test("with no grades, each inexact placeholder row is evasive while a real row is not", () => {
  const view = mapCandidate(
    input({
      application: {
        answers: {
          "Why this role?": "see resume thanks",
          "Work authorization?": "not applicable",
          "A real question?": REAL_ANSWER,
        },
        cover_letter: null,
        parsed_experience: [],
      },
      evals: { ...input().evals, answerGrades: [] },
    }),
  );

  const byQuestion = Object.fromEntries(view.answers.map((row) => [row.q, row]));
  assert.equal(byQuestion["Why this role?"]?.kind, "flag");
  assert.equal(byQuestion["Why this role?"]?.verdict, "EVASIVE");
  assert.equal(byQuestion["Work authorization?"]?.kind, "flag");
  assert.equal(byQuestion["Work authorization?"]?.verdict, "EVASIVE");
  assert.equal(byQuestion["A real question?"]?.kind, "neutral");
  assert.equal(byQuestion["A real question?"]?.verdict, undefined);

  // Two of three are blank, so the file flag and the Blank column still fire.
  assert.equal(view.refusedToAnswer, true);
  assert.equal(view.answersRead.label, "Blank");
  assert.equal(view.answersRead.level, "weak");
});

test("with no grades, one inexact placeholder among three does not flag the file", () => {
  const view = mapCandidate(
    input({
      application: {
        answers: {
          "Why this role?": "see resume thanks",
          "Second?": REAL_ANSWER,
          "Third?": REAL_ANSWER,
        },
        cover_letter: null,
        parsed_experience: [],
      },
      evals: { ...input().evals, answerGrades: [], fitRead: null },
      read: null,
      score: null,
    }),
  );
  const placeholder = view.answers.find((row) => row.q === "Why this role?");
  assert.equal(placeholder?.kind, "flag");
  assert.equal(placeholder?.verdict, "EVASIVE");
  assert.equal(view.refusedToAnswer, false);
  assert.notEqual(view.answersRead.label, "Blank");
});
