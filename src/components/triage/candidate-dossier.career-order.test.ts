/**
 * Requisite-chart ordering.
 *
 * An applicant's Workable experience entries are stored as résumé roles and sent
 * to the evaluator as parsed roles. The dossier then borrows each career step's
 * dates from a résumé role. These tests render that dossier from the real
 * parse → evaluator-normalize → mapCandidate path and read the chart the reviewer
 * sees.
 *
 * They fail while a career step can inherit another job's start year through a
 * short company or title fragment. A later fix should make them pass without
 * changing the assertions: borrow a period only when the full company name
 * matches after trimming and case-folding, never via a six-character slice,
 * a contains check in either direction, or a title fragment. An undated step
 * keeps its original order.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import path from "node:path";
import test from "node:test";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { WorkspaceApi } from "./use-workspace";
import type { TriageData } from "./context";
import type { EvaluatorInput } from "../../lib/scoring/evaluator";
import type { MapInput } from "../../lib/triage/from-supabase";
import type { CandidateRow, RoAssessmentRow, ScoreRow } from "../../lib/types";
import type { SeatContext } from "../../lib/jobs/seat-context";
import type { CategoryKey } from "../../lib/types";

// The dossier imports a server action. Loading that module outside the Next
// bundler pulls in `server-only`, which throws in plain Node. The chart itself
// is client render code; this only lets that module graph load.
const modulePrototype = (Module as unknown as { prototype: { require: (id: string) => unknown } }).prototype;
const originalRequire = modulePrototype.require;
modulePrototype.require = function (this: unknown, id: string) {
  if (id === "server-only") return {};
  return originalRequire.call(this, id);
};

type DossierModule = {
  CandidateDossier: ComponentType<{
    wsApi: WorkspaceApi;
    activeId: string;
    openPool: () => void;
    stages: [];
  }>;
};
type ContextModule = { TriageDataProvider: ComponentType<{ value: TriageData; children?: unknown }> };
type EvaluatorModule = {
  buildEvaluatorRequest: (input: EvaluatorInput) => {
    messages: Array<{ content: string | Array<{ type: string; text?: string }> }>;
  };
  parseEvaluatorMessage: (
    message: {
      stop_reason: "end_turn";
      content: Array<{ type: "text"; text: string }>;
    },
    input: EvaluatorInput,
  ) => {
    heuristic?: boolean;
    roReads: Array<{
      role: string;
      company: string;
      years: number;
      stratum: string;
      stratumRange: string;
      verbs: { I: string[]; II: string[]; III: string[] };
    }>;
  } | null;
};
type MapModule = { mapCandidate: (input: MapInput) => import("../../lib/triage/types").Candidate };

let dossierModule: DossierModule;
let contextModule: ContextModule;
let evaluatorModule: EvaluatorModule;
let mapModule: MapModule;

test.before(async () => {
  [dossierModule, contextModule, evaluatorModule, mapModule] = await Promise.all([
    import("./candidate-dossier") as Promise<DossierModule>,
    import("./context") as Promise<ContextModule>,
    import("../../lib/scoring/evaluator") as Promise<EvaluatorModule>,
    import("../../lib/triage/from-supabase") as Promise<MapModule>,
  ]);
});

type WorkableExperience = {
  title: string;
  company: string;
  start_date: string;
  end_date?: string;
  current?: boolean;
  summary: string;
};

type CareerRead = {
  stratum: string;
  /** Defaults to the résumé company. Set when the stored career step differs. */
  company?: string;
  /** Defaults to the résumé title. */
  role?: string;
};

type ParsedExperience = {
  title: string;
  company: string;
  start: string;
  end: string | undefined;
  current: boolean;
  summary: string;
};

/** The real parseExperience body from workable-sync, types stripped so it can run. */
function loadParseExperience(): (candidate: { experience_entries?: WorkableExperience[] | null }) => ParsedExperience[] {
  const src = readFileSync(path.join(process.cwd(), "src/lib/sync/workable-sync.ts"), "utf8");
  const start = src.indexOf("function parseExperience(");
  const end = src.indexOf("\nfunction parseEducation(");
  if (start < 0 || end < start) throw new Error("parseExperience source not found");
  const js = src.slice(start, end).replace(/: WorkableCandidate\b/, "");
  return new Function(`${js}\nreturn parseExperience;`)() as (candidate: {
    experience_entries?: WorkableExperience[] | null;
  }) => ParsedExperience[];
}

const parseExperience = loadParseExperience();

const weights: Record<CategoryKey, number> = {
  principal: 20,
  environment: 20,
  scope: 20,
  writing: 15,
  tenure: 15,
  local: 10,
};

const seat: SeatContext = {
  jobShortcode: "JOB1",
  jobTitle: "Clinical Operations Lead",
  seatStratum: "II",
  jdSummary: "Runs the study desk.",
  categoryLabels: {
    principal: "Principal",
    environment: "Environment",
    scope: "Scope",
    writing: "Writing",
    tenure: "Tenure",
    local: "Local",
  },
};

function evaluatorInput(roles: ParsedExperience[]): EvaluatorInput {
  return {
    name: "Applicant",
    resumeText: roles.map((r) => `${r.title} at ${r.company}\n${r.summary}`).join("\n\n"),
    roles,
    answers: { "Tell us about a study you ran.": "I scheduled visits and kept the binder current." },
    coverLetter: "I am applying for the operations seat.",
    seat,
    weights,
    rubricSchemaVersion: "legacy-v1",
    method: "Judge the work the applicant actually did.",
  };
}

/**
 * Model message whose roReads.company / roReads.role are the employer and title
 * from the parsed roles (the company and role fields in the evaluator schema),
 * plus a stratum. parseEvaluatorMessage is the product's normalizer.
 */
function modelReply(roles: ParsedExperience[], reads: CareerRead[]) {
  const roReads = roles.map((role, i) => {
    const read = reads[i] ?? { stratum: "I" };
    return {
      role: read.role ?? role.title,
      company: read.company ?? role.company,
      years: 1,
      stratum: read.stratum,
      stratumRange: read.stratum,
      verbs: { I: [], II: [], III: [] },
      read: `${role.title} at ${role.company}.`,
      level: read.stratum,
    };
  });
  return {
    stop_reason: "end_turn" as const,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({
          categoryScores: { principal: 10, environment: 10, scope: 10, writing: 8, tenure: 8, local: 5 },
          answerGrades: [
            {
              question: "Tell us about a study you ran.",
              verdict: "SURFACE",
              note: "Names the work.",
              kind: "screen",
            },
          ],
          roReads,
        }),
      },
    ],
  };
}

/** Shape written to ro_assessments.per_role in scoreCandidate. */
function perRoleFromEvaluation(
  evaluation: NonNullable<ReturnType<EvaluatorModule["parseEvaluatorMessage"]>>,
): RoAssessmentRow["per_role"] {
  return evaluation.roReads.map((r) => ({
    role: r.role,
    company: r.company,
    years: r.years,
    stratum: r.stratum,
    stratum_range: r.stratumRange,
    verbs: r.verbs,
  }));
}

const candidateRow: CandidateRow = {
  workable_id: "cand_chart",
  job_shortcode: "JOB1",
  name: "Chart Applicant",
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
    id: "score_chart",
    candidate_id: "cand_chart",
    rubric_version: 1,
    category_scores: { principal: 10, environment: 10, scope: 10, writing: 8, tenure: 8, local: 5 },
    total: 51,
    salary_value: "justified",
    confidence: "high",
    model_version: "test",
    created_at: "2026-06-01T00:00:00.000Z",
  };
}

function renderDossier(entries: WorkableExperience[], reads: CareerRead[]) {
  const parsed = parseExperience({ experience_entries: entries });
  const input = evaluatorInput(parsed);
  const request = evaluatorModule.buildEvaluatorRequest(input);
  const userContent = request.messages[0]?.content;
  const userPrompt = typeof userContent === "string" ? userContent : (userContent ?? []).map((block) => block.text ?? "").join("\n");
  assert.ok(userPrompt.length > 0);
  const evaluation = evaluatorModule.parseEvaluatorMessage(modelReply(parsed, reads), input);
  assert.ok(evaluation, "evaluator normalizer dropped the career reads");
  assert.equal(evaluation.heuristic, undefined);

  const ro: RoAssessmentRow = {
    id: "ro_chart",
    candidate_id: "cand_chart",
    per_role: perRoleFromEvaluation(evaluation),
    seat_stratum: "II",
    current_capability: "II",
    trajectory: "plateaued",
    text_confidence: "confirmed",
    basis: "reasoning",
    created_at: "2026-06-01T00:00:00.000Z",
  };

  const mapped = mapModule.mapCandidate({
    candidate: candidateRow,
    score: score(),
    ro,
    overlay: null,
    application: {
      answers: { "Tell us about a study you ran.": "I scheduled visits and kept the binder current." },
      cover_letter: "I am applying for the operations seat.",
      parsed_experience: parsed,
    },
    narrative: [],
    evals: {
      invest: null,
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
  } satisfies MapInput);

  const data: TriageData = {
    candidates: [mapped],
    meta: { title: "Pool", jobShortcode: "JOB1", jobUrl: "", healthState: "", healthRead: "", total: 1 },
    jobs: [],
    viewer: { label: "Reviewer", kind: "other" },
    rubricMd: "",
    specMd: "",
    stages: [],
    findCandidate: (id) => (id === mapped.id ? mapped : undefined),
  };

  const noop = () => {};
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
    hydrated: true,
    busy: {},
    chatBusy: {},
    notice: null,
    clearNotice: noop,
    sendChat: noop,
    clearChat: noop,
    toggleDq: noop,
    bulkDq: noop,
    setDqMany: noop,
    openCount: 0,
    runDeep: noop,
    setDecision: noop,
    setProcessStatus: noop,
    moveStage: noop,
    sendToScreen: noop,
    reanalyze: noop,
    compareRubric: noop,
    resync: noop,
    effTimeline: () => [],
    editCell: noop,
    addRow: noop,
    removeRow: noop,
    setReply: noop,
    setTranscript: noop,
    addCorrection: noop,
    logActivity: noop,
    updateAssessment: noop,
  } as WorkspaceApi;

  const html = renderToStaticMarkup(
    createElement(
      contextModule.TriageDataProvider,
      { value: data },
      createElement(dossierModule.CandidateDossier, {
        wsApi,
        activeId: mapped.id,
        openPool: noop,
        stages: [],
      }),
    ),
  );

  return { html, userPrompt: userPrompt as string, parsed, perRole: ro.per_role };
}

function chartCompanyLabels(html: string): string[] {
  const start = html.indexOf("<svg");
  const end = html.indexOf("</svg>");
  assert.ok(start >= 0 && end > start, "requisite chart svg missing");
  const svg = html.slice(start, end);
  const texts = [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((m) => m[1].trim());
  return texts.filter((t) => !/^(I{1,3}|IV|V|VI|VII|IX|Education)$/.test(t));
}

function chartStrata(html: string): string[] {
  const start = html.indexOf("<svg");
  const end = html.indexOf("</svg>");
  const svg = html.slice(start, end);
  return [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)]
    .map((m) => m[1].trim())
    .filter((t) => /^(I{1,3}|IV|V|VI|VII|IX)$/.test(t));
}

function recordRows(html: string): Array<{ years: string; org: string; role: string; accomplishment: string; ro: string }> {
  const tableStart = html.indexOf("<table");
  const tableEnd = html.indexOf("</table>");
  assert.ok(tableStart >= 0 && tableEnd > tableStart, "record table missing");
  const table = html.slice(tableStart, tableEnd);
  const rows = [...table.matchAll(/<tr\b[\s\S]*?<\/tr>/g)].slice(1);
  return rows.map((row) => {
    const cells = [...row[0].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((c) =>
      c[1].replace(/<[^>]+>/g, "").trim(),
    );
    return {
      years: cells[0] ?? "",
      org: cells[1] ?? "",
      role: cells[2] ?? "",
      accomplishment: cells[4] ?? "",
      ro: cells[5] ?? "",
    };
  });
}

test("stronger employer listed first lends its start year to a junior step and reorders the requisite chart", () => {
  const entries: WorkableExperience[] = [
    {
      title: "Director of Operations",
      company: "Clinical Partners",
      start_date: "2015-06-15",
      end_date: "2020-12-15",
      summary: "Led a 40-site research network",
    },
    {
      title: "Office Manager",
      company: "Harbor Medical",
      start_date: "2019-03-15",
      end_date: "2021-08-15",
      summary: "Ran a 12-person front office",
    },
    {
      title: "Front Desk Coordinator",
      company: "Clinic",
      start_date: "2023-06-15",
      current: true,
      summary: "Greeted patients and booked visits",
    },
  ];
  const { html, userPrompt, parsed, perRole } = renderDossier(entries, [
    { stratum: "IIIb" },
    { stratum: "IIa" },
    { stratum: "I" },
  ]);

  assert.deepEqual(
    parsed.map((r) => r.company),
    ["Clinical Partners", "Harbor Medical", "Clinic"],
  );
  const promptCompanies = [...userPrompt.matchAll(/"company": "([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(promptCompanies, ["Clinical Partners", "Harbor Medical", "Clinic"]);
  assert.deepEqual(
    perRole.map((r) => r.company),
    ["Clinical Partners", "Harbor Medical", "Clinic"],
  );

  // Oldest start → newest. Clinic's own start is 2023, after Harbor Medical.
  assert.deepEqual(chartCompanyLabels(html), ["Clinical Partners", "Harbor Medical", "Clinic"]);
  assert.deepEqual(chartStrata(html), ["III", "II", "I"]);

  const clinic = recordRows(html).find((r) => r.org === "Clinic");
  assert.ok(clinic, "Clinic row missing from the record");
  assert.match(clinic.years, /2023/);
  assert.doesNotMatch(clinic.years, /2015/);
  assert.match(clinic.accomplishment, /Greeted patients/);
  assert.doesNotMatch(clinic.accomplishment, /40-site/);
  assert.equal(clinic.ro, "I");

  const senior = recordRows(html).find((r) => r.org === "Clinical Partners");
  assert.ok(senior);
  assert.match(senior.years, /2015/);
  assert.match(senior.accomplishment, /40-site/);
});

test("a later junior employer listed first is not drawn as a climb ahead of an earlier senior role", () => {
  const entries: WorkableExperience[] = [
    {
      title: "Front Desk Coordinator",
      company: "Clinic",
      start_date: "2023-06-15",
      current: true,
      summary: "Greeted patients and booked visits",
    },
    {
      title: "Director of Operations",
      company: "Clinical Partners",
      start_date: "2015-06-15",
      end_date: "2020-12-15",
      summary: "Led a 40-site research network",
    },
  ];
  const { html } = renderDossier(entries, [{ stratum: "I" }, { stratum: "IIIb" }]);

  // 2015 senior role, then the 2023 junior role. The line falls; it does not climb.
  assert.deepEqual(chartCompanyLabels(html), ["Clinical Partners", "Clinic"]);
  assert.deepEqual(chartStrata(html), ["III", "I"]);

  const clinic = recordRows(html).find((r) => r.org === "Clinic");
  assert.ok(clinic);
  assert.match(clinic.years, /2023/);
  assert.doesNotMatch(clinic.years, /2015/);
});

test("a shared six-letter prefix does not make Harbor Medical the same employer as Harborview Clinic", () => {
  const entries: WorkableExperience[] = [
    {
      title: "Office Manager",
      company: "Harbor Medical",
      start_date: "2019-03-15",
      end_date: "2021-08-15",
      summary: "Ran a 12-person front office",
    },
    {
      title: "Director of Nursing",
      company: "Harborview Clinic",
      start_date: "2010-06-15",
      end_date: "2018-06-15",
      summary: "Led inpatient nursing",
    },
  ];
  const { html } = renderDossier(entries, [
    { stratum: "IIa", company: "  HARBOR MEDICAL  " },
    { stratum: "IIIb" },
  ]);

  // The chart labels the career step. Trimmed case is kept; only the borrowed year must be Harbor Medical's.
  assert.deepEqual(chartCompanyLabels(html), ["Harborview Clinic", "HARBOR MEDICAL"]);
  assert.deepEqual(chartStrata(html), ["III", "II"]);

  const harbor = recordRows(html).find((r) => r.org === "HARBOR MEDICAL");
  assert.ok(harbor);
  assert.match(harbor.years, /2019/);
  assert.doesNotMatch(harbor.years, /2010/);
});

test("a short title fragment does not lend another job's start year when the employers differ", () => {
  const entries: WorkableExperience[] = [
    {
      title: "Director of Clinical Operations",
      company: "Harbor Medical",
      start_date: "2015-06-15",
      end_date: "2020-12-15",
      summary: "Led a 40-site research network",
    },
    {
      title: "Program Manager",
      company: "Brightpath Labs",
      start_date: "2019-03-15",
      end_date: "2021-08-15",
      summary: "Ran a 12-person front office",
    },
    {
      title: "Clinical Coordinator",
      company: "Northwind",
      start_date: "2023-06-15",
      current: true,
      summary: "Greeted patients and booked visits",
    },
  ];
  // Career-step employers do not match any résumé employer, so the only way to
  // borrow a period is the title-fragment fallback. That must not fire.
  const { html } = renderDossier(entries, [
    { stratum: "IIa", company: "Redwood", role: "Program Manager" },
    { stratum: "I", company: "Maple", role: "Clinical Coordinator" },
    { stratum: "IIIb", company: "Cedar", role: "Director of Clinical Operations" },
  ]);

  assert.deepEqual(chartCompanyLabels(html), ["Redwood", "Maple", "Cedar"]);
  assert.deepEqual(chartStrata(html), ["II", "I", "III"]);

  const rows = recordRows(html);
  assert.deepEqual(
    rows.map((r) => r.org),
    ["Redwood", "Maple", "Cedar"],
  );
  for (const row of rows) {
    assert.equal(row.years, "—", `${row.org} borrowed a résumé period`);
    assert.doesNotMatch(row.accomplishment, /40-site|12-person|Greeted patients/);
  }
});

test("distinct employers keep chronological order, including case and surrounding space", () => {
  const entries: WorkableExperience[] = [
    {
      title: "Scientist",
      company: "Alpha Labs",
      start_date: "2015-06-15",
      end_date: "2018-06-15",
      summary: "Ran bench assays",
    },
    {
      title: "Manager",
      company: "Beta Works",
      start_date: "2019-03-15",
      end_date: "2021-08-15",
      summary: "Ran a 12-person team",
    },
    {
      title: "Director",
      company: "Delta Health",
      start_date: "2023-06-15",
      current: true,
      summary: "Led the regional desk",
    },
  ];
  const { html } = renderDossier(entries, [
    { stratum: "I", company: "ALPHA LABS" },
    { stratum: "IIa", company: "  Beta Works  " },
    { stratum: "IIIb" },
  ]);

  assert.deepEqual(chartCompanyLabels(html), ["ALPHA LABS", "Beta Works", "Delta Health"]);
  assert.deepEqual(chartStrata(html), ["I", "II", "III"]);

  const beta = recordRows(html).find((r) => r.org === "Beta Works");
  assert.ok(beta);
  assert.match(beta.years, /2019/);
});
