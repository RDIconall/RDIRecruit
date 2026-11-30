import assert from "node:assert/strict";
import test from "node:test";
import type { AnswerGradePayload, CandidateRow, ScoreRow } from "../types";
import { cityState } from "./format";
import { mapCandidate, type MapInput } from "./from-supabase";
import type { FitRead } from "./fit-read";

/**
 * Spec for the hiring-inbox location column.
 *
 * An applicant's Workable address is stored as candidates.location
 * (workable-sync.ts) and, when that column is empty, read from raw.address.
 * mapCandidate shortens it with cityState and the pool column renders that
 * string. These cases fail while a comma-separated part is treated as a
 * street merely because it contains st, dr, ct, or a similar token.
 *
 * A part is a street only when it starts with a street number, or when one
 * of those tokens is a whole suffix after a number. Saint-named cities stay.
 */

const candidateRow: CandidateRow = {
  workable_id: "cand_loc",
  job_shortcode: "JOB1",
  name: "Test Candidate",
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
    id: "score_loc",
    candidate_id: "cand_loc",
    rubric_version: 1,
    category_scores: { principal: 0, environment: 0, scope: 0, writing: 0, tenure: 0, local: 0 },
    total: 88,
    salary_value: "justified",
    confidence: "high",
    model_version: "test",
    created_at: "2026-06-01T00:00:00.000Z",
  };
}

function grade(): AnswerGradePayload {
  return {
    question: "How would you handle a missing source document?",
    answer: "I would escalate it to the study lead and log the deviation before the next monitoring visit.",
    verdict: "OWNED",
    present: ["deviation logging"],
    note: "",
    kind: "screen",
  };
}

function fit(): FitRead {
  return {
    reply: "Owned the BSL-2 stand-up; answers name real work.",
    sentiment: "good",
    appliedFit: "Fits this posting.",
    rdiFit: "We would want them in the building.",
    suggestedSeat: "",
  };
}

function input(location: string | null, rawAddress?: string): MapInput {
  return {
    candidate: {
      ...candidateRow,
      location,
      raw: rawAddress ? { address: rawAddress } : null,
    },
    score: score(),
    ro: null,
    overlay: null,
    application: { answers: null, cover_letter: "A real cover letter.", parsed_experience: [] },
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

function expectShort(cases: Array<[string, string]>) {
  const misses = cases
    .map(([raw, want]) => ({ raw, want, got: cityState(raw) }))
    .filter((row) => row.got !== row.want);
  assert.deepEqual(misses, []);
}

test("state-present shortener keeps cities whose names contain a street token", () => {
  expectShort([
    ["St. Louis, MO", "St. Louis, MO"],
    ["St. Louis, Missouri, USA", "St. Louis, MO"],
    ["St Louis, Missouri", "St Louis, MO"],
    ["St. Paul, MN", "St. Paul, MN"],
    ["St. Augustine, FL", "St. Augustine, FL"],
    ["East St. Louis, IL", "East St. Louis, IL"],
    ["Port St. Lucie, FL", "Port St. Lucie, FL"],
    ["Dr. Phillips, FL", "Dr. Phillips, FL"],
    ["Ste. Genevieve, MO", "Ste. Genevieve, MO"],
    ["Washington Court House, OH", "Washington Court House, OH"],
    ["La Place, LA", "La Place, LA"],
    ["West Ct, NY", "West Ct, NY"],
    ["Saint Louis, MO", "Saint Louis, MO"],
    ["Pasadena, California, USA", "Pasadena, CA"],
  ]);
});

test("state-present shortener still drops a numbered street line", () => {
  expectShort([
    ["400 Hacker Blvd Apt 5, San Jose, CA 95123", "San Jose, CA"],
    ["11126 Aqua Vista St Apt 3, Studio City, CA 91602", "Studio City, CA"],
    ["1234 Olive St, St. Louis, MO 63101", "St. Louis, MO"],
    ["10 Drury Ct, St. Paul, MN 55102", "St. Paul, MN"],
    ["332 Clemmie Roads, Colorado, USA", "Colorado"],
    ["1200 Wilshire Blvd Apt 14, Pasadena, California 91101, USA", "Pasadena, CA"],
  ]);
});

test("no-state shortener does not discard a city that contains a street token", () => {
  expectShort([
    ["St. Louis", "St. Louis"],
    ["St. Paul", "St. Paul"],
    ["Dr. Phillips", "Dr. Phillips"],
    ["St. Louis, 123 Olive St", "St. Louis"],
    ["St. Paul, 10 Drury Ct", "St. Paul"],
    ["Dr. Phillips, 8000 Dr Phillips Blvd", "Dr. Phillips"],
    ["Washington Court House, 100 Main St", "Washington Court House"],
    ["123 Olive St, St. Louis", "St. Louis"],
    ["123 Main St, Remote", "Remote"],
    ["Remote", "Remote"],
  ]);
});

test("inbox column keeps St. Louis when the stored applicant address is the location", () => {
  const view = mapCandidate(input("St. Louis, MO"));
  assert.equal(view.locationShort, "St. Louis, MO");
});

test("inbox column keeps the saint city from a full mailing address", () => {
  const view = mapCandidate(input("1234 Olive St, St. Louis, MO 63101"));
  assert.equal(view.locationShort, "St. Louis, MO");
});

test("inbox column reads raw.address when the location column is empty", () => {
  const view = mapCandidate(input(null, "St. Paul, Minnesota, United States"));
  assert.equal(view.locationShort, "St. Paul, MN");
});

test("inbox column keeps St. Paul from the address copied onto the candidate row", () => {
  const view = mapCandidate(input("", "10 Drury Ct, St. Paul, MN 55102"));
  assert.equal(view.locationShort, "St. Paul, MN");
});
