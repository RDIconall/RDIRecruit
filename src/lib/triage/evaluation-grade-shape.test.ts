import assert from "node:assert/strict";
import test from "node:test";
import type { AnswerGradePayload, CandidateRow, NarrativeSegment, ScoreRow } from "../types";
import { mapCandidate, type MapInput } from "./from-supabase";
import type { FitRead } from "./fit-read";

/**
 * Spec for the hiring-inbox crash on non-string evaluation JSON.
 *
 * These tests fail while mapCandidate (and the helpers it always runs) call
 * string methods on dig_in / verification / answer_grade / invest_head /
 * role_read fields. They pass once those values are coerced to text, a
 * non-object payload is treated as missing, and one bad applicant cannot
 * throw out of the mapper.
 */

const candidateRow: CandidateRow = {
  workable_id: "cand_poison",
  job_shortcode: "JOB1",
  name: "Poison Case",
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
    id: "score_1",
    candidate_id: candidateRow.workable_id,
    rubric_version: 1,
    category_scores: { principal: 0, environment: 0, scope: 0, writing: 0, tenure: 0, local: 0 },
    total,
    salary_value: "justified",
    confidence: "high",
    model_version: "test",
    created_at: "2026-06-01T00:00:00.000Z",
  };
}

function grade(over: Record<string, unknown> = {}): AnswerGradePayload {
  return {
    question: "How would you handle a missing source document?",
    answer: "I would escalate it and log the deviation.",
    verdict: "OWNED",
    present: ["deviation logging"],
    note: "",
    kind: "screen",
    ...over,
  } as AnswerGradePayload;
}

function fit(): FitRead {
  return {
    reply: "Owned the BSL-2 stand-up.",
    sentiment: "good",
    appliedFit: "Fits this posting.",
    rdiFit: "We would want them in the building.",
    suggestedSeat: "",
  };
}

function base(id = candidateRow.workable_id): MapInput {
  return {
    candidate: { ...candidateRow, workable_id: id },
    score: score(88),
    ro: null,
    overlay: null,
    application: {
      answers: { "How would you handle a missing source document?": "I would escalate it and log the deviation." },
      cover_letter: "A real cover letter.",
      parsed_experience: [],
    },
    narrative: [
      { span: "2020 – 2024", type: "role", text: "Analyst at Acme Bio" },
    ] as NarrativeSegment[],
    evals: {
      invest: {
        complement: "technician",
        head: "Work off the desk",
        removes: "monitoring load",
        vector: "priced about right",
        summary: "Runs monitoring end to end.",
        ask: "$120k",
      },
      dig: {
        quality: "Good",
        mix: "owned answers",
        integrity: "Clear",
        integrityNote: "",
        careerRead: "Steady clinical-ops path.",
        resolve: [],
      },
      verification: {
        read: "No material discrepancy.",
        claims: [
          {
            category: "local",
            application: "Los Angeles",
            profile: "Los Angeles",
            verdict: "CONFIRMED",
            note: "Same city",
          },
        ],
        questions: [],
        actions: [],
      },
      roleReads: [
        {
          role: "Analyst",
          company: "Acme Bio",
          read: "Ran the study.",
          level: "II",
          burden: "monitoring",
          stratum: "II",
          quote: "Owned the tracker.",
        },
      ],
      answerGrades: [grade(), grade(), grade()],
      fitRead: fit(),
    },
    interviewEvidence: [],
    read: null,
    rank: 1,
    jobLocation: "Van Nuys, CA",
    jobShortcode: "JOB1",
  };
}

function mapped(input: MapInput) {
  return mapCandidate(input);
}

test("string integrity and verification reads still surface", () => {
  const view = mapped(
    base(),
  );
  const flagged = mapped({
    ...base(),
    evals: {
      ...base().evals,
      dig: {
        quality: "Weak",
        mix: "thin",
        integrity: "Material",
        integrityNote: "Dates do not line up.",
        careerRead: "Short stays.",
        resolve: [],
      },
      verification: {
        read: "Material discrepancy on tenure.",
        claims: [
          {
            category: "tenure",
            application: "5 years",
            profile: "2 years",
            verdict: "DISCREPANCY",
            note: "Gap",
          },
        ],
        questions: [],
        actions: [],
      },
    },
  });
  assert.equal(view.id, candidateRow.workable_id);
  assert.equal(view.mismatch, true);
  assert.ok(flagged.redFlags.some((flag) => flag.flag === "Integrity"));
  assert.ok(flagged.redFlags.some((flag) => /discrepancy/i.test(flag.flag)));
});

function expectMapped(name: string, input: MapInput) {
  test(name, () => {
    const view = mapped(input);
    assert.equal(view.id, input.candidate.workable_id);
    assert.equal(typeof view.why, "string");
    assert.equal(typeof view.flag, "string");
  });
}

expectMapped("numeric dig_in.integrity does not throw", {
  ...base(),
  evals: {
    ...base().evals,
    dig: { ...base().evals.dig!, integrity: 1 as unknown as string },
  },
});

expectMapped("object dig_in.integrity does not throw", {
  ...base(),
  evals: {
    ...base().evals,
    dig: { ...base().evals.dig!, integrity: { level: 1 } as unknown as string },
  },
});

expectMapped("boolean dig_in.integrity does not throw", {
  ...base(),
  evals: {
    ...base().evals,
    dig: { ...base().evals.dig!, integrity: true as unknown as string },
  },
});

expectMapped("array dig_in.integrity does not throw", {
  ...base(),
  evals: {
    ...base().evals,
    dig: { ...base().evals.dig!, integrity: ["material"] as unknown as string },
  },
});

expectMapped("numeric dig_in.careerRead does not throw", {
  ...base(),
  evals: {
    ...base().evals,
    dig: { ...base().evals.dig!, careerRead: 12 as unknown as string },
  },
});

expectMapped("numeric dig_in.mix does not throw", {
  ...base(),
  evals: {
    ...base().evals,
    invest: { ...base().evals.invest!, vector: "" },
    roleReads: [{ ...base().evals.roleReads[0]!, read: "" }],
    dig: { ...base().evals.dig!, mix: 3 as unknown as string },
  },
});

expectMapped("numeric invest vector does not throw", {
  ...base(),
  evals: {
    ...base().evals,
    invest: { ...base().evals.invest!, vector: 9 as unknown as string },
    roleReads: [{ ...base().evals.roleReads[0]!, read: "" }],
  },
});

expectMapped("numeric role_read text does not throw", {
  ...base(),
  evals: {
    ...base().evals,
    invest: { ...base().evals.invest!, vector: "" },
    roleReads: [{ ...base().evals.roleReads[0]!, read: 4 as unknown as string }],
  },
});

expectMapped("non-object dig_in payload is treated as missing", {
  ...base(),
  evals: { ...base().evals, dig: 4 as unknown as MapInput["evals"]["dig"] },
});

expectMapped("numeric verification.read does not throw", {
  ...base(),
  evals: {
    ...base().evals,
    verification: { ...base().evals.verification!, read: 7 as unknown as string },
  },
});

expectMapped("object verification.read does not throw", {
  ...base(),
  evals: {
    ...base().evals,
    verification: { ...base().evals.verification!, read: { text: "no" } as unknown as string },
  },
});

expectMapped("numeric claim verdict does not throw", {
  ...base(),
  evals: {
    ...base().evals,
    verification: {
      ...base().evals.verification!,
      read: "Clear",
      claims: [{ category: "local", application: "LA", profile: "LA", verdict: 1 as unknown as "CONFIRMED", note: "" }],
    },
  },
});

expectMapped("numeric claim category does not throw", {
  ...base(),
  evals: {
    ...base().evals,
    verification: {
      ...base().evals.verification!,
      read: "Clear",
      claims: [{ category: 2 as unknown as string, application: "LA", profile: "LA", verdict: "CONFIRMED", note: "" }],
    },
  },
});

expectMapped("non-array verification.claims does not throw", {
  ...base(),
  evals: {
    ...base().evals,
    verification: { ...base().evals.verification!, read: "Clear", claims: 9 as unknown as [] },
  },
});

expectMapped("null claim does not throw", {
  ...base(),
  evals: {
    ...base().evals,
    verification: {
      ...base().evals.verification!,
      read: "Clear",
      claims: [null as unknown as { category: string; application: string; profile: string; verdict: "CONFIRMED"; note: string }],
    },
  },
});

expectMapped("non-object verification payload is treated as missing", {
  ...base(),
  evals: { ...base().evals, verification: 5 as unknown as MapInput["evals"]["verification"] },
});

expectMapped("numeric answer_grade verdict does not throw", {
  ...base(),
  evals: { ...base().evals, answerGrades: [grade({ verdict: 1 })] },
});

expectMapped("numeric answer_grade question does not throw", {
  ...base(),
  evals: { ...base().evals, answerGrades: [grade({ question: 8, verdict: "OWNED" })] },
});

expectMapped("numeric answer text does not throw", {
  ...base(),
  application: { answers: null, cover_letter: "A real cover letter.", parsed_experience: [] },
  evals: { ...base().evals, answerGrades: [grade({ question: "Unmatched question", answer: 11, verdict: "OWNED" })] },
});

expectMapped("null answer grade does not throw", {
  ...base(),
  evals: { ...base().evals, answerGrades: [null as unknown as AnswerGradePayload] },
});

expectMapped("numeric invest ask does not throw", {
  ...base(),
  evals: {
    ...base().evals,
    invest: { ...base().evals.invest!, ask: 120 as unknown as string },
  },
});

expectMapped("numeric invest summary does not throw", {
  ...base(),
  evals: {
    ...base().evals,
    fitRead: null,
    dig: { ...base().evals.dig!, careerRead: "" },
    invest: { ...base().evals.invest!, summary: 15 as unknown as string },
  },
});

expectMapped("numeric role_read company does not throw", {
  ...base(),
  evals: {
    ...base().evals,
    roleReads: [{ ...base().evals.roleReads[0]!, company: 6 as unknown as string }],
  },
});

test("one poisoned applicant does not discard a sibling", () => {
  const good = base("cand_good");
  const poisoned = {
    ...base("cand_bad"),
    evals: {
      ...base().evals,
      dig: { ...base().evals.dig!, integrity: 1 as unknown as string },
    },
  };
  const views = [good, poisoned].map((input) => mapped(input));
  assert.deepEqual(
    views.map((view) => view.id),
    ["cand_good", "cand_bad"],
  );
});
