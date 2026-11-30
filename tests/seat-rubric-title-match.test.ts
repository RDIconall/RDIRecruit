import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import Module from "node:module";
import type { AddressInfo } from "node:net";

import { decisionReadFromEvaluation } from "../src/lib/analysis/decision.ts";
import { buildSeatContext } from "../src/lib/jobs/seat-context.ts";
import { DEFAULT_RUBRIC_MD, type ParsedRubric } from "../src/lib/rubric/parser.ts";
import {
  BUILTIN_SEAT_RUBRICS,
  CLINICAL_DATA_MANAGER,
  FOUNDING_ENGINEER,
  HEAD_CLINICAL_OPS,
  LAB_DIRECTOR,
  MONITORING_STANDARDS,
  PROPOSAL_MANAGER,
  getBuiltinSeatRubric,
} from "../src/lib/rubric/seat-rubrics.ts";
import type { EvaluatorInput } from "../src/lib/scoring/evaluator.ts";

/**
 * Spec for built-in seat matching.
 *
 * A published Workable title selects a built-in seat only when it is that seat's
 * full title, or the job shortcode is that seat's known shortcode. Any other
 * posting, including one whose title merely contains an alias, keeps the default
 * rubric until someone saves a rubric for that job. An earlier alias must not
 * take a title that also names a later seat.
 *
 * These assertions fail while substring aliases still choose the rubric.
 */

const requireWithStub = Module.prototype.require;
Module.prototype.require = function (this: NodeJS.Module, id: string) {
  if (id === "server-only") return {};
  return requireWithStub.apply(this, arguments);
};

type Row = Record<string, unknown>;

const db: Record<string, Row[]> = {
  rubrics: [],
  jobs: [],
  job_rubrics: [],
};

function resetDb(next?: { rubrics?: Row[]; jobs?: Row[]; job_rubrics?: Row[] }) {
  db.rubrics = next?.rubrics ?? [];
  db.jobs = next?.jobs ?? [];
  db.job_rubrics = next?.job_rubrics ?? [];
}

function putJob(shortcode: string, title: string) {
  db.jobs = [{ shortcode, title, raw: { full_description: `<p>${title}</p>` } }];
  db.rubrics = [];
  db.job_rubrics = [];
}

/** PostgREST filter shape used by @supabase/postgrest-js 2.108.1 (`eq.`, `order`, `limit`). */
function rowsFor(table: string, url: URL): Row[] {
  let rows = [...(db[table] ?? [])];
  for (const [key, value] of url.searchParams.entries()) {
    if (key === "select" || key === "limit" || key === "order") continue;
    const match = /^eq\.(.*)$/.exec(value);
    if (!match) continue;
    const expected = match[1] ?? "";
    rows = rows.filter((row) => String(row[key]) === expected);
  }
  const order = url.searchParams.get("order");
  if (order) {
    const [column, direction] = order.split(".");
    rows.sort((a, b) => {
      const av = a[column ?? ""] as number | string;
      const bv = b[column ?? ""] as number | string;
      if (av === bv) return 0;
      const cmp = av > bv ? 1 : -1;
      return direction === "desc" ? -cmp : cmp;
    });
  }
  const limit = url.searchParams.get("limit");
  if (limit) rows = rows.slice(0, Number(limit));
  const select = url.searchParams.get("select");
  if (select && select !== "*") {
    const columns = select.split(",").map((column) => column.trim());
    rows = rows.map((row) => {
      const picked: Row = {};
      for (const column of columns) picked[column] = row[column];
      return picked;
    });
  }
  return rows;
}

let server: http.Server;
let getActiveRubric: (jobShortcode: string | null | undefined) => Promise<ParsedRubric>;
let getJobRubric: (jobShortcode: string) => Promise<{ rubricMd: string; specMd: string }>;
let getSeedRubricForJob: (
  title: string | null | undefined,
  shortcode?: string | null,
) => Promise<string | null>;
let getActiveRubricMarkdown: (jobShortcode: string) => Promise<{
  markdown: string | null;
  source: "saved" | "seed" | "none";
  version: number | null;
}>;
let buildEvaluatorRequest: typeof import("../src/lib/scoring/evaluator.ts").buildEvaluatorRequest;
let parseEvaluatorMessage: typeof import("../src/lib/scoring/evaluator.ts").parseEvaluatorMessage;

const FALSE_FRIENDS = [
  "Head of Clinical Data",
  "Study Delivery Coordinator",
  "Proposal Coordinator",
  "Product Engineer Intern",
  "Clinical Monitoring Coordinator",
  "LC-MS Analyst",
  "Head of Clinical Data Manager",
  "Clinical Research Associate - Study Delivery",
  "Clinical Research Associate Intern",
  "Data Management Coordinator",
  "Talent Pool Coordinator",
  "Staff Accountant",
  "Research Assistant",
] as const;

test.before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const table = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
    if (!Object.hasOwn(db, table)) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: "missing" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(rowsFor(table, url)));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  process.env.SUPABASE_URL = `http://127.0.0.1:${port}`;
  process.env.SUPABASE_SERVICE_KEY = "test-service-key";

  const service = await import("../src/lib/rubric/service.ts");
  const store = await import("../src/lib/rubric/store.ts");
  const seed = await import("../src/lib/docs/seed.ts");
  const actions = await import("../src/app/actions/rubrics.ts");
  const evaluator = await import("../src/lib/scoring/evaluator.ts");
  getActiveRubric = service.getActiveRubric;
  getJobRubric = store.getJobRubric;
  getSeedRubricForJob = seed.getSeedRubricForJob;
  getActiveRubricMarkdown = actions.getActiveRubricMarkdown;
  buildEvaluatorRequest = evaluator.buildEvaluatorRequest;
  parseEvaluatorMessage = evaluator.parseEvaluatorMessage;
});

test.after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

test("known shortcodes and full seat titles still select that seat", () => {
  for (const seat of BUILTIN_SEAT_RUBRICS) {
    assert.equal(getBuiltinSeatRubric({ shortcode: seat.shortcode })?.shortcode, seat.shortcode);
    assert.equal(
      getBuiltinSeatRubric({ shortcode: "PUBLISHED", title: seat.title })?.shortcode,
      seat.shortcode,
    );
    assert.equal(
      getBuiltinSeatRubric({ shortcode: "PUBLISHED", title: `  ${seat.title.toUpperCase()}  ` })?.shortcode,
      seat.shortcode,
    );
  }
  assert.equal(
    getBuiltinSeatRubric({
      shortcode: LAB_DIRECTOR,
      title: "Proposal Manager - Study Design",
    })?.shortcode,
    LAB_DIRECTOR,
  );
});

test("alias fragments do not select a built-in seat", () => {
  for (const title of FALSE_FRIENDS) {
    assert.equal(
      getBuiltinSeatRubric({ shortcode: "PUBLISHED", title }),
      null,
      title,
    );
  }
});

test("a saved rubric is the one that is graded, including when the title contains an alias", async () => {
  const saved = "# Saved rubric for this posting\n\n## Weights\n- Principal: 25\n";
  db.jobs = [{ shortcode: "SAVED1", title: "Study Delivery Coordinator" }];
  db.rubrics = [
    { job_shortcode: "SAVED1", version: 1, name: "Old", raw_md: "# old", active: false },
    { job_shortcode: "SAVED1", version: 2, name: "Current", raw_md: saved, active: true },
    { job_shortcode: "OTHER", version: 9, name: "Elsewhere", raw_md: "# other job", active: true },
  ];
  db.job_rubrics = [{ job_shortcode: "SAVED1", rubric_md: saved, spec_md: "Spec" }];

  const active = await getActiveRubric("SAVED1");
  assert.equal(active.rawMd, saved);
  assert.equal(active.name, "Current");

  const editor = await getActiveRubricMarkdown("SAVED1");
  assert.equal(editor.source, "saved");
  assert.equal(editor.markdown, saved);

  const jobRubric = await getJobRubric("SAVED1");
  assert.equal(jobRubric.rubricMd, saved);
});

test("a posting with no saved rubric keeps the default rubric unless the title is exact", async () => {
  for (const [index, title] of FALSE_FRIENDS.entries()) {
    const shortcode = `JOB${index}`;
    putJob(shortcode, title);

    const active = await getActiveRubric(shortcode);
    assert.equal(active.rawMd, DEFAULT_RUBRIC_MD, title);
    assert.equal(active.schemaVersion, "legacy-v1", title);
    assert.deepEqual(active.dimensions, [], title);

    const seed = await getSeedRubricForJob(title, shortcode);
    assert.equal(seed, null, title);

    const editor = await getActiveRubricMarkdown(shortcode);
    assert.equal(editor.source, "none", title);
    assert.equal(editor.markdown, null, title);

    const jobRubric = await getJobRubric(shortcode);
    assert.equal(jobRubric.rubricMd, "", title);
  }
});

test("exact titles still grade with that seat when nothing is saved", async () => {
  for (const seat of BUILTIN_SEAT_RUBRICS) {
    putJob(seat.shortcode + "X", seat.title);
    const active = await getActiveRubric(seat.shortcode + "X");
    assert.match(active.rawMd, new RegExp(`SHORTCODE: ${seat.shortcode}`));
    const jobRubric = await getJobRubric(seat.shortcode + "X");
    assert.match(jobRubric.rubricMd, new RegExp(`SHORTCODE: ${seat.shortcode}`));
  }
});

test("coordinator and intern postings are not capped by another seat's critical gate", async () => {
  const titles = [
    "Head of Clinical Data",
    "Study Delivery Coordinator",
    "Head of Clinical Data Manager",
    "Clinical Research Associate - Study Delivery",
    "Product Engineer Intern",
  ];
  for (const [index, title] of titles.entries()) {
    const shortcode = `GATE${index}`;
    putJob(shortcode, title);
    const rubric = await getActiveRubric(shortcode);
    const evaluation = grade(rubric, title, shortcode);
    const read = decisionReadFromEvaluation(evaluation, false, "test-model");
    assert.equal(read.decision, "interview", `${title} total ${evaluation.total} band ${evaluation.decisionBand}`);
    assert.equal(read.next, "Interview", title);
    assert.equal(evaluation.decisionBand, "STRONG", title);
    assert.ok(evaluation.total >= 85, `${title} total ${evaluation.total}`);
    assert.deepEqual(evaluation.capReasons, [], title);

    const request = buildEvaluatorRequest(evaluatorInput(rubric, title, shortcode));
    const brief = JSON.stringify(request);
    assert.equal(brief.includes("SHORTCODE: " + HEAD_CLINICAL_OPS), false, title);
    assert.equal(brief.includes("SHORTCODE: " + FOUNDING_ENGINEER), false, title);
    assert.equal(brief.includes("SHORTCODE: " + CLINICAL_DATA_MANAGER), false, title);
    assert.equal(brief.includes("SHORTCODE: " + PROPOSAL_MANAGER), false, title);
    assert.equal(brief.includes("SHORTCODE: " + MONITORING_STANDARDS), false, title);
    assert.equal(brief.includes("SHORTCODE: " + LAB_DIRECTOR), false, title);
  }
});

function evaluatorInput(rubric: ParsedRubric, title: string, shortcode: string): EvaluatorInput {
  return {
    name: "Applicant",
    resumeText: "Coordinated study visits and kept the tracker current for three years.",
    roles: [
      {
        title: "Coordinator",
        company: "Clinic",
        start: "2016-01",
        current: true,
        summary: "Ran day-to-day study coordination.",
      },
    ],
    answers: { "Why this role?": "I have done the coordination work on the posting." },
    coverLetter: null,
    seat: buildSeatContext({ shortcode, title }),
    weights: rubric.weights,
    dimensions: rubric.dimensions,
    rubricSchemaVersion: rubric.schemaVersion,
    rubricGuidance: rubric.rawMd,
    method: "Judge the posted job.",
    methodologyVersion: 1,
  };
}

function grade(rubric: ParsedRubric, title: string, shortcode: string) {
  const seatDimensionScores: Record<string, number> = {};
  for (const dimension of rubric.dimensions) {
    seatDimensionScores[dimension.key] =
      dimension.criticalMinimum != null ? 0 : dimension.weight;
  }
  const payload = {
    categoryScores: {
      principal: 17,
      environment: 20,
      scope: 20,
      writing: 15,
      tenure: 10,
      local: 10,
    },
    seatDimensionScores,
    rubricSchemaVersion: rubric.schemaVersion,
    integrityGate: { status: "clear", note: "" },
    otherGateResults: [],
    answerGrades: [{ verdict: "OWNED", question: "Why this role?", answer: "Coordination." }],
    verification: { read: "Clean", claims: [] },
    salaryValue: "unstated",
    salaryAsk: null,
    summary: "Has done the coordination work on the posting.",
    triage: { why: "Has done the coordination work on the posting." },
  };
  const evaluation = parseEvaluatorMessage(
    {
      stop_reason: "end_turn",
      content: [{ type: "text", text: JSON.stringify(payload) }],
    },
    evaluatorInput(rubric, title, shortcode),
  );
  assert.ok(evaluation, title);
  return evaluation;
}
