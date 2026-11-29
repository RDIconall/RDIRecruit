import assert from "node:assert/strict";
import test from "node:test";
import { buildLifeNarrative } from "./builder.ts";
import { narrativeFromParsedResume, experienceFromParsedResume } from "../resume/narrative-from-parse.ts";
import { parseResumeIntelligently } from "../resume/parse-resume.ts";
import { mapCandidate, type MapInput } from "../triage/from-supabase.ts";
import { analyzeTenureStability } from "../triage/tenure-stability.ts";
import type { AnswerGradePayload, CandidateRow, NarrativeSegment, ScoreRow } from "../types.ts";
import type { FitRead } from "../triage/fit-read.ts";

/**
 * Applicant-controlled chronology, in the shape `parseExperience` stores
 * (`start`/`end` copied from Workable `start_date`/`end_date`, `current` copied
 * through). Scoring then rebuilds the dossier timeline from these rows.
 */
type Role = {
  title: string;
  company: string;
  start?: string;
  end?: string;
  current?: boolean;
};

const NOW = new Date();

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Year-month `offset` months from the real current month, as `YYYY-MM` (UTC). */
function shiftMonth(offset: number): string {
  const d = new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() + offset, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

function gaps(segments: NarrativeSegment[]): NarrativeSegment[] {
  return segments.filter((segment) => segment.type === "gap");
}

function roleSpan(segments: NarrativeSegment[], company: string): string {
  const segment = segments.find((item) => item.type === "role" && item.text.endsWith(`at ${company}`));
  assert.ok(segment, `expected a role segment for ${company}`);
  return segment.span;
}

function workableRoles(roles: Role[]) {
  return roles.map((role) => ({
    title: role.title,
    company: role.company,
    start: role.start ? `${role.start}-01` : undefined,
    end: role.end ? `${role.end}-01` : undefined,
    current: role.current,
    summary: "Owned the work.",
  }));
}

/** Résumé-ingest reshape, then the same experience rows the scorer feeds the builder. */
async function narrativeAfterResumeIngest(roles: Role[]): Promise<NarrativeSegment[]> {
  const parsed = await parseResumeIntelligently({
    candidateName: "Applicant",
    resumeText: "Workable structured experience.",
    workableExperience: workableRoles(roles),
    workableEducation: [],
  });
  return buildLifeNarrative({
    experience: experienceFromParsedResume(parsed),
    education: [],
  });
}

const candidateRow: CandidateRow = {
  workable_id: "cand_gap",
  job_shortcode: "JOB1",
  name: "Gap Applicant",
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
    id: "score_gap",
    candidate_id: "cand_gap",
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
    reply: "Does not clear the bar for this seat.",
    sentiment: "negative",
    appliedFit: "Below the bar.",
    rdiFit: "Would not staff them.",
    suggestedSeat: "",
  };
}

function dossier(roles: Role[], segments: NarrativeSegment[]) {
  const input: MapInput = {
    candidate: candidateRow,
    score: score(),
    ro: null,
    overlay: null,
    application: {
      answers: { "How would you handle a missing source document?": "I would escalate it." },
      cover_letter: "A real cover letter.",
      parsed_experience: roles.map((role) => ({
        title: role.title,
        company: role.company,
        start: role.start ?? null,
        end: role.end ?? null,
        current: Boolean(role.current),
        summary: "Owned the work.",
      })),
    },
    narrative: segments,
    evals: {
      invest: {
        complement: "technician",
        head: "Work off the desk",
        removes: "monitoring load",
        vector: "priced about right",
        summary: "Does not remove the burden.",
        ask: "$120k",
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
  return mapCandidate(input);
}

const honestFour: Role[] = [
  { title: "Coordinator", company: "Alpha", start: "2010-01", end: "2012-01" },
  { title: "Associate", company: "Beta", start: "2015-01", end: "2016-01" },
  { title: "Associate", company: "Gamma", start: "2016-02", end: "2017-01" },
  { title: "Associate", company: "Delta", start: "2017-02", end: "2018-01" },
];

test("dated breaks longer than two months become gap rows and the pattern cut", () => {
  const segments = buildLifeNarrative({ experience: [...honestFour].reverse(), education: [] });
  assert.equal(gaps(segments).length, 1);
  const view = dossier(honestFour, segments);
  assert.equal(view.decision, "reject");
  assert.equal(view.cutGroup, "pattern");
  assert.equal(view.cite, "Timeline");
  assert.equal(view.timeline.filter((row) => row.type === "gap").length, 1);
});

test("an open role still records the break before a job that has not started", () => {
  const segments = buildLifeNarrative({
    experience: [
      { title: "Current", company: "Now Co", start: "2020-01", current: true },
      { title: "Planned", company: "Later Co", start: shiftMonth(18), end: shiftMonth(24) },
    ],
    education: [],
  });
  assert.equal(gaps(segments).length, 1);
});

test("a future end date is clamped, so the break before a later start is kept", () => {
  const roles: Role[] = [
    { title: "Early", company: "Old Co", start: "2016-01", end: "2040-01" },
    { title: "Next", company: "Future Co", start: shiftMonth(18), end: shiftMonth(20) },
    { title: "Third", company: "Third Co", start: shiftMonth(21), end: shiftMonth(23) },
    { title: "Fourth", company: "Fourth Co", start: shiftMonth(24), end: shiftMonth(27) },
  ];
  const segments = buildLifeNarrative({ experience: [...roles].reverse(), education: [] });
  assert.ok(gaps(segments).length >= 1);
  assert.doesNotMatch(roleSpan(segments, "Old Co"), /2040/);
  assert.doesNotMatch(roleSpan(segments, "Old Co"), /present/i);

  const view = dossier(roles, segments);
  assert.equal(view.cutGroup, "pattern");
  assert.equal(view.cite, "Timeline");
  assert.ok(view.timeline.some((row) => row.type === "gap"));
  const early = view.resume.roles.find((role) => role.company === "Old Co");
  assert.ok(early);
  assert.doesNotMatch(early.period, /2040/);
});

test("marking an early job current does not drop the end date that shows the breaks", () => {
  const roles: Role[] = [
    { title: "Early", company: "Old Co", start: "2010-01", end: "2011-06", current: true },
    { title: "Middle", company: "Mid Co", start: "2014-06", end: "2015-06", current: true },
    { title: "Latest", company: "New Co", start: "2019-01", end: "2021-01" },
  ];
  const segments = buildLifeNarrative({ experience: roles, education: [] });
  assert.ok(gaps(segments).length >= 2);
  assert.match(roleSpan(segments, "Old Co"), /2011-06/);
  assert.doesNotMatch(roleSpan(segments, "Old Co"), /present/i);
  assert.doesNotMatch(roleSpan(segments, "Mid Co"), /present/i);

  const view = dossier(roles, segments);
  assert.equal(view.cutGroup, "pattern");
  const early = view.resume.roles.find((role) => role.company === "Old Co");
  assert.ok(early);
  assert.match(early.period, /2011/);
  assert.doesNotMatch(early.period, /present/i);
});

test("a blank end is not treated as still current once a later role has started", () => {
  const roles: Role[] = [
    { title: "Early", company: "Old Co", start: "2010-01" },
    { title: "Middle", company: "Mid Co", start: "2014-01", end: "2016-01" },
    { title: "Ahead", company: "Ahead Co", start: shiftMonth(18), end: shiftMonth(24) },
  ];
  const segments = buildLifeNarrative({ experience: roles, education: [] });
  assert.doesNotMatch(roleSpan(segments, "Old Co"), /present/i);
  assert.equal(gaps(segments).length >= 1, true);

  const view = dossier(roles, segments);
  const early = view.resume.roles.find((role) => role.company === "Old Co");
  assert.ok(early);
  assert.doesNotMatch(early.period, /present/i);
});

test("a current flag without an end is not still current once a later role has started", () => {
  const segments = buildLifeNarrative({
    experience: [
      { title: "Early", company: "Old Co", start: "2010-01", current: true },
      { title: "Later", company: "New Co", start: "2018-01", end: "2020-01" },
    ],
    education: [],
  });
  assert.doesNotMatch(roleSpan(segments, "Old Co"), /present/i);
});

test("an unparseable end does not erase the break before a later start", () => {
  const roles: Role[] = [
    { title: "Early", company: "Old Co", start: "2012-01", end: "not-a-date" },
    { title: "Later", company: "Future Co", start: shiftMonth(18), end: shiftMonth(24) },
  ];
  const segments = buildLifeNarrative({ experience: roles, education: [] });
  assert.ok(gaps(segments).length >= 1);
  assert.doesNotMatch(roleSpan(segments, "Old Co"), /not-a/);
});

test("an unparseable end is not shown as current when a later role has already started", () => {
  const segments = buildLifeNarrative({
    experience: [
      { title: "Early", company: "Old Co", start: "2010-01", end: "not-a-date" },
      { title: "Later", company: "New Co", start: "2018-01", end: "2020-01" },
    ],
    education: [],
  });
  assert.doesNotMatch(roleSpan(segments, "Old Co"), /present/i);
  assert.doesNotMatch(roleSpan(segments, "Old Co"), /not-a/);
});

test("resume ingest keeps future, current, and blank ends from hiding the same breaks", async () => {
  const future = await narrativeAfterResumeIngest([
    { title: "Early", company: "Old Co", start: "2016-01", end: "2040-01" },
    { title: "Next", company: "Future Co", start: shiftMonth(18), end: shiftMonth(24) },
  ]);
  assert.ok(gaps(future).length >= 1);
  assert.doesNotMatch(roleSpan(future, "Old Co"), /2040/);

  const current = await narrativeAfterResumeIngest([
    { title: "Early", company: "Old Co", start: "2010-01", end: "2011-06", current: true },
    { title: "Middle", company: "Mid Co", start: "2014-06", end: "2015-06", current: true },
    { title: "Latest", company: "New Co", start: "2019-01", end: "2021-01" },
  ]);
  assert.ok(gaps(current).length >= 2);
  assert.doesNotMatch(roleSpan(current, "Old Co"), /present/i);
  assert.match(roleSpan(current, "Old Co"), /2011-06/);

  const blank = await narrativeAfterResumeIngest([
    { title: "Early", company: "Old Co", start: "2010-01" },
    { title: "Later", company: "New Co", start: "2018-01", end: "2020-01" },
  ]);
  assert.doesNotMatch(roleSpan(blank, "Old Co"), /present/i);
});

test("ingest chronology does not label an earlier role as still current", async () => {
  const parsed = await parseResumeIntelligently({
    candidateName: "Applicant",
    resumeText: "Workable structured experience.",
    workableExperience: workableRoles([
      { title: "Early", company: "Old Co", start: "2010-01", end: "2011-06", current: true },
      { title: "Later", company: "New Co", start: "2018-01", end: "2020-01" },
    ]),
    workableEducation: [],
  });
  const segments = narrativeFromParsedResume(parsed);
  assert.doesNotMatch(roleSpan(segments, "Old Co"), /present/i);
  assert.match(roleSpan(segments, "Old Co"), /2011-06/);
});

const TENURE_NOW = new Date("2026-11-01T00:00:00Z");

test("tenure does not treat a future end as a multi-year anchor", () => {
  const stability = analyzeTenureStability(
    [
      { title: "Short A", company: "A", start: "2022-01", end: "2022-06" },
      { title: "Short B", company: "B", start: "2023-01", end: "2023-06" },
      { title: "Inflated", company: "C", start: "2025-06", end: "2040-01" },
    ],
    TENURE_NOW,
  );
  assert.equal(stability.longAnchorCount, 0);
  assert.equal(stability.severity, "severe");
});

test("tenure does not keep an early current or blank role open after a later role started", () => {
  const flaggedCurrent = analyzeTenureStability(
    [
      { title: "Early", company: "Old Co", start: "2023-01", end: "2023-07", current: true },
      { title: "Short B", company: "B", start: "2024-02", end: "2024-08" },
      { title: "Short C", company: "C", start: "2025-01", end: "2025-06" },
    ],
    TENURE_NOW,
  );
  assert.equal(flaggedCurrent.longAnchorCount, 0);
  assert.equal(flaggedCurrent.severity, "severe");

  const blank = analyzeTenureStability(
    [
      { title: "Early", company: "Old Co", start: "2015-01", end: null, current: false },
      { title: "Short B", company: "B", start: "2022-01", end: "2022-06" },
      { title: "Short C", company: "C", start: "2023-01", end: "2023-06" },
    ],
    TENURE_NOW,
  );
  assert.equal(blank.longAnchorCount, 0);
  assert.equal(blank.severity, "severe");
});
