/**
 * Spec for the integrity-flag removal bug.
 *
 * These tests fail while a résumé ingest can replace the grader's verification
 * row with a clean chronology stub. They pass once the hiring board still shows
 * the grader's discrepancy after ingest, recapture, and résumé backfill.
 *
 * The stand-in answers the PostgREST and Storage HTTP that
 * @supabase/postgrest-js 2.108.1 and @supabase/storage-js 2.108.1 emit.
 * Inserts apply `evaluations.created_at default now()`. The parser, ingest
 * writer, cron handler, and board mapper run as shipped.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, mock, test } from "node:test";

if (typeof mock.module !== "function") {
  throw new Error(
    "Run with: npx tsx --experimental-test-module-mocks --test src/lib/resume/integrity-stub-verification.test.ts",
  );
}
mock.module("server-only", {
  defaultExport: {},
  namedExports: {},
});

delete process.env.CRON_SECRET;
process.env.SUPABASE_URL = "http://127.0.0.1:9";
process.env.SUPABASE_SERVICE_KEY = "placeholder-not-a-secret";
process.env.WORKABLE_TOKEN = "placeholder-not-a-secret";
process.env.WORKABLE_API_KEY = "";
process.env.WORKABLE_SUBDOMAIN = "fixture.example";
process.env.CLERK_SECRET_KEY = "placeholder-not-a-secret";
process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = fixtureLivePublishableKey();
process.env.NEXT_PUBLIC_CLERK_KEYLESS_DISABLED = "1";

const RESUME_TEXT = [
  "Résumé body the chronology parser never reads.",
  "Employed at Acme only from March 2023 to April 2023.",
  "The application claims ten continuous years at Acme.",
  "Those two accounts of the same employer cannot both be true.",
].join("\n");

const RESUME_URL = "https://resume-fixture.example/resume.txt";
const JOB = "JOB1";

type Row = Record<string, unknown>;

const memory = createMemorySupabase();

describe("résumé ingest must not drop a stored discrepancy", { concurrency: 1 }, () => {
  test("recapture of named ids leaves the grader's verification on the board", async () => {
    const { GET } = await import("../../app/api/cron/backfill-resumes/route.ts");
    const { loadOneCandidate } = await import("../triage/load.ts");
    const { NextRequest } = await import("next/server");

    memory.reset();
    seedGradedCandidate("claims-victim", {
      fit: "negative",
      verification: discrepancyClaims(),
      storedResume: true,
    });
    seedGradedCandidate("read-victim", {
      fit: "good",
      verification: discrepancyReadOnly(),
      storedResume: true,
    });
    seedGradedCandidate("control-victim", {
      fit: "negative",
      verification: discrepancyClaims(),
      storedResume: true,
    });
    const restore = installFetch();
    try {
      const before = await loadOneCandidate("claims-victim");
      assert.ok(before);
      assertDiscrepancySurvives(before.candidate, "claims-before");
      assert.equal(before.candidate.cutGroup, "evidence");

      const middleware = (await import("../../middleware.ts")).default;
      const request = new NextRequest(
        "https://fixture.example/api/cron/backfill-resumes?mode=recapture&ids=claims-victim,read-victim",
        { method: "GET", headers: { accept: "application/json" } },
      );
      assert.equal(request.headers.get("authorization"), null);

      const gate = await middleware(request, {} as never);
      assert.equal(
        middlewareAllows(gate),
        true,
        `cron middleware refused the unauthenticated recapture before the handler ran (${gate.status})`,
      );

      const response = await GET(request);
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      assert.equal(body.mode, "recapture");
      assert.equal(body.ingested, 2, JSON.stringify(body));

      const claims = await loadOneCandidate("claims-victim");
      const read = await loadOneCandidate("read-victim");
      const control = await loadOneCandidate("control-victim");
      assert.ok(claims && read && control);

      assertDiscrepancySurvives(claims.candidate, "claims");
      assert.equal(claims.candidate.decision, "reject");
      assert.equal(claims.candidate.cutGroup, "evidence");
      assert.equal(claims.candidate.cite, "Verification");

      assert.equal(read.candidate.decision, "interview");
      assert.equal(read.candidate.mismatchLabel, "Contradiction", "read lost the Contradiction label");

      assertDiscrepancySurvives(control.candidate, "control");
      assert.equal(control.candidate.cutGroup, "evidence");
      assert.equal(
        memory.rows("evaluations").filter((row) => row.candidate_id === "control-victim" && row.kind === "verification").length,
        1,
      );

      const dig = memory
        .rows("evaluations")
        .find((row) => row.candidate_id === "claims-victim" && row.kind === "dig_in");
      assert.equal((dig?.payload as { integrityNote?: string } | undefined)?.integrityNote, "Dig-in note stays.");
    } finally {
      restore();
    }
  });

  test("default résumé backfill leaves a discrepancy on a file that had no stored copy", async () => {
    const { GET } = await import("../../app/api/cron/backfill-resumes/route.ts");
    const { loadOneCandidate } = await import("../triage/load.ts");
    const { NextRequest } = await import("next/server");

    memory.reset();
    seedGradedCandidate("backfill-victim", {
      fit: "good",
      verification: discrepancyClaims(),
      storedResume: false,
    });
    seedGradedCandidate("backfill-control", {
      fit: "good",
      verification: discrepancyClaims(),
      storedResume: true,
    });
    const restore = installFetch();
    try {
      const before = await loadOneCandidate("backfill-victim");
      assert.ok(before);
      assertDiscrepancySurvives(before.candidate, "backfill-before");

      const request = new NextRequest("https://fixture.example/api/cron/backfill-resumes", {
        method: "GET",
        headers: { accept: "application/json" },
      });
      assert.equal(request.headers.get("authorization"), null);

      const response = await GET(request);
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      assert.equal(body.ingested, 1, JSON.stringify(body));

      const victim = await loadOneCandidate("backfill-victim");
      const control = await loadOneCandidate("backfill-control");
      assert.ok(victim && control);
      assertDiscrepancySurvives(victim.candidate, "backfill");
      assert.equal(victim.candidate.mismatchLabel, "Contradiction");
      assert.equal(victim.candidate.decision, "interview");
      assertDiscrepancySurvives(control.candidate, "backfill-control");
      assert.equal(
        memory.rows("evaluations").filter((row) => row.candidate_id === "backfill-control" && row.kind === "verification").length,
        1,
      );
    } finally {
      restore();
    }
  });

  test("direct résumé ingest keeps a read-only discrepancy ahead of the chronology stub", async () => {
    const { ingestResumeForCandidate } = await import("./ingest.ts");
    const { loadOneCandidate } = await import("../triage/load.ts");

    memory.reset();
    seedGradedCandidate("direct-victim", {
      fit: "negative",
      verification: discrepancyReadOnly(),
      storedResume: true,
    });
    const restore = installFetch();
    try {
      const before = await loadOneCandidate("direct-victim");
      assert.ok(before);
      assert.equal(before.candidate.mismatchLabel, "Contradiction");
      assert.equal(before.candidate.cutGroup, "evidence");
      const result = await ingestResumeForCandidate({
        candidateId: "direct-victim",
        candidateName: "Direct Victim",
        resumeUrl: RESUME_URL,
        workableUpdatedAt: "2026-02-01T00:00:00.000Z",
        parsedExperience: workableExperience(),
        parsedEducation: [],
        force: true,
      });
      assert.ok(result);
      assert.equal(result.text.includes("March 2023"), true);
      assert.equal(result.parsed.modelVersion, "heuristic");

      const loaded = await loadOneCandidate("direct-victim");
      assert.ok(loaded);
      assert.equal(loaded.candidate.mismatchLabel, "Contradiction", "direct lost the Contradiction label");
      assert.equal(loaded.candidate.cutGroup, "evidence");
      assert.equal(loaded.candidate.cite, "Verification");
    } finally {
      restore();
    }
  });
});

function assertDiscrepancySurvives(candidate: { mismatchLabel?: string; redFlags: Array<{ flag: string; detail: string }> }, label: string) {
  assert.equal(candidate.mismatchLabel, "Contradiction", `${label} lost the Contradiction label`);
  assert.equal(
    candidate.redFlags.some((flag) => /discrepancy/i.test(flag.flag) && /ten years at Acme/i.test(flag.detail)),
    true,
    `${label} lost the discrepancy flag: ${JSON.stringify(candidate.redFlags)}`,
  );
}

function discrepancyClaims() {
  return {
    read: "Material discrepancy between the application and the profile.",
    claims: [
      {
        category: "tenure",
        application: "Ten years at Acme",
        profile: "Two months at Acme",
        verdict: "DISCREPANCY",
        note: "Application says ten years at Acme; the profile says two months.",
      },
    ],
    questions: [],
    actions: [],
  };
}

function discrepancyReadOnly() {
  return {
    read: "Material discrepancy between the application and the profile.",
    claims: [
      {
        category: "tenure",
        application: "Ten years at Acme",
        profile: "Two months at Acme",
        verdict: "CONFIRMED",
        note: "The read is what marks the discrepancy; this claim is not a DISCREPANCY verdict.",
      },
    ],
    questions: [],
    actions: [],
  };
}

function workableExperience() {
  return [
    {
      title: "Clinical Lead",
      company: "Acme",
      start: "2012-01-01",
      end: null,
      current: true,
      summary: "Led monitoring for a decade.",
    },
  ];
}

function seedGradedCandidate(
  id: string,
  input: { fit: "good" | "negative"; verification: Row; storedResume: boolean },
) {
  memory.table("candidates").push({
    workable_id: id,
    job_shortcode: JOB,
    name: id,
    email: null,
    phone: null,
    location: "Los Angeles, CA",
    stage: "Applied",
    disqualified: false,
    source: "applied",
    raw: null,
    photo_url: null,
    created_at: "2024-06-01T00:00:00.000Z",
    workable_updated_at: "2026-02-01T00:00:00.000Z",
    analysis_hash: "already-graded",
    synced_at: "2024-06-01T00:00:00.000Z",
  });
  memory.table("applications").push({
    id: `app-${id}`,
    candidate_id: id,
    answers: { "How do you handle a missing source?": "I stop and log it before the next visit." },
    cover_letter: "I led study operations at Acme for ten years.",
    resume_url: RESUME_URL,
    resume_storage_path: input.storedResume ? `${id}/resume.pdf` : null,
    resume_source_hash: input.storedResume ? "stale-hash" : null,
    resume_text: input.storedResume ? "previously stored résumé text" : null,
    parsed_experience: workableExperience(),
    parsed_education: [],
    resume_ingested_at: input.storedResume ? "2024-06-02T00:00:00.000Z" : null,
  });
  memory.table("scores").push({
    id: `score-${id}`,
    candidate_id: id,
    rubric_version: 1,
    category_scores: {},
    total: 88,
    salary_value: "justified",
    confidence: "high",
    model_version: "test",
    created_at: "2024-06-01T00:00:00.000Z",
  });
  const gradedAt = "2024-06-03T00:00:00.000Z";
  memory.table("evaluations").push(
    {
      id: `invest-${id}`,
      candidate_id: id,
      kind: "invest_head",
      ref: null,
      payload: {
        complement: "owner",
        head: "Risk off the company",
        removes: "monitoring load",
        vector: "priced about right",
        summary: "Runs monitoring end to end.",
        ask: "$120k",
      },
      created_at: gradedAt,
    },
    {
      id: `dig-${id}`,
      candidate_id: id,
      kind: "dig_in",
      ref: null,
      payload: {
        quality: "owned",
        mix: "mixed",
        integrity: "clear",
        integrityNote: "Dig-in note stays.",
        careerRead: "Career is continuous.",
        resolve: [],
      },
      created_at: gradedAt,
    },
    {
      id: `verify-${id}`,
      candidate_id: id,
      kind: "verification",
      ref: "profile",
      payload: input.verification,
      model_version: "grader",
      created_at: gradedAt,
    },
    {
      id: `fit-${id}`,
      candidate_id: id,
      kind: "fit_read",
      ref: null,
      payload: {
        reply: "Owns the monitoring desk.",
        sentiment: input.fit,
        appliedFit: "Fits this posting.",
        rdiFit: "We would want a closer look.",
        suggestedSeat: "",
      },
      created_at: gradedAt,
    },
  );
}

function installFetch() {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("http://127.0.0.1:9/")) return handleSupabase(url, init);
    if (url.startsWith("https://fixture.example.workable.com/spi/v3/jobs/") && url.includes("/candidates/")) {
      const id = decodeURIComponent(url.split("/candidates/")[1]?.split("?")[0] ?? "");
      const row = memory.table("candidates").find((candidate) => candidate.workable_id === id);
      if (!row) return new Response("missing", { status: 404 });
      const body = {
        candidate: {
          id,
          name: row.name,
          firstname: "Pat",
          lastname: "Candidate",
          headline: "Clinical Lead",
          account: { subdomain: "fixture.example", name: "Fixture" },
          job: { shortcode: JOB, title: "Clinical Data Manager" },
          stage: "Applied",
          disqualified: false,
          disqualification_reason: null,
          hired_at: null,
          sourced: false,
          profile_url: `https://fixture.example.workable.com/backend/jobs/${JOB}/candidates/${id}`,
          address: "Los Angeles, CA",
          phone: "",
          email: "",
          created_at: "2024-06-01T00:00:00.000Z",
          updated_at: "2026-02-01T00:00:00.000Z",
          resume_url: RESUME_URL,
          cover_letter: "I led study operations at Acme for ten years.",
          experience_entries: [
            {
              title: "Clinical Lead",
              company: "Acme",
              industry: "Research",
              start_date: "2012-01-01",
              end_date: "",
              current: true,
              summary: "Led monitoring for a decade.",
            },
          ],
          education_entries: [],
          answers: [
            {
              question: { body: "How do you handle a missing source?" },
              answer: { body: "I stop and log it before the next visit." },
            },
          ],
        },
      };
      return Response.json(body);
    }
    if (url === RESUME_URL) {
      return new Response(RESUME_TEXT, {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    throw new Error(`unexpected fetch ${url} init=${init?.method ?? "GET"}`);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

function middlewareAllows(response: Response): boolean {
  if (response.status === 401 || response.status === 403 || response.status === 404) return false;
  const location = response.headers.get("location");
  if (location) return false;
  const rewrite = response.headers.get("x-middleware-rewrite") ?? "";
  if (rewrite.includes("/clerk_")) return false;
  return response.status === 200;
}

function fixtureLivePublishableKey(): string {
  const encoded = Buffer.from("clerk.fixture.example$").toString("base64").replace(/=+$/, "");
  return `pk_live_${encoded}`;
}

function createMemorySupabase() {
  const tables = new Map<string, Row[]>();
  let clock = Date.parse("2026-06-01T00:00:00.000Z");

  function nowIso() {
    clock += 1000;
    return new Date(clock).toISOString();
  }

  function table(name: string): Row[] {
    let rows = tables.get(name);
    if (!rows) {
      rows = [];
      tables.set(name, rows);
    }
    return rows;
  }

  return {
    reset() {
      tables.clear();
    },
    table,
    rows(name: string) {
      return table(name).map((row) => clone(row));
    },
    nowIso,
  };
}

const QUERY_KEYS = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);

function handleSupabase(url: string, init?: RequestInit): Response {
  const parsed = new URL(url);
  if (parsed.pathname.startsWith("/storage/v1/object/")) {
    return Response.json({ Key: parsed.pathname, Id: "obj" });
  }
  if (!parsed.pathname.startsWith("/rest/v1/")) {
    throw new Error(`unexpected supabase path ${parsed.pathname}`);
  }
  const table = decodeURIComponent(parsed.pathname.slice("/rest/v1/".length));
  const method = (init?.method ?? "GET").toUpperCase();
  const rows = memory.table(table);
  const prefer = headerValue(init, "prefer");

  if (method === "GET" || method === "HEAD") {
    let selected = rows.filter((row) => rowMatches(row, parsed.searchParams));
    const order = parsed.searchParams.get("order");
    if (order) {
      const [column, direction, nulls] = order.split(".");
      const ascending = direction !== "desc";
      const nullsFirst = nulls === "nullsfirst" || (nulls == null && !ascending);
      selected = [...selected].sort((left, right) => compareRows(left, right, column ?? "", ascending, nullsFirst));
    }
    const limit = parsed.searchParams.get("limit");
    if (limit) selected = selected.slice(0, Number(limit));
    const projected = selected.map((row) => project(row, parsed.searchParams.get("select")));
    return Response.json(projected);
  }

  if (method === "POST" && prefer.includes("resolution=merge-duplicates")) {
    const payload = readJsonBody(init);
    const key = parsed.searchParams.get("on_conflict");
    if (!key) throw new Error(`upsert without on_conflict for ${table}`);
    const existing = rows.find((row) => row[key] === (payload as Row)[key]);
    if (existing) Object.assign(existing, payload);
    else rows.push(applyInsertDefaults(table, { ...(payload as Row) }, memory.nowIso));
    return new Response(null, { status: 201 });
  }
  if (method === "POST") {
    const payload = readJsonBody(init);
    rows.push(applyInsertDefaults(table, { ...(payload as Row) }, memory.nowIso));
    return new Response(null, { status: 201 });
  }
  const matched = rows.filter((row) => rowMatches(row, parsed.searchParams));
  if (method === "PATCH") {
    const payload = readJsonBody(init);
    for (const row of matched) Object.assign(row, payload);
    return new Response(null, { status: 204 });
  }
  if (method === "DELETE") {
    const keep = rows.filter((row) => !matched.includes(row));
    rows.splice(0, rows.length, ...keep);
    return new Response(null, { status: 204 });
  }
  throw new Error(`unexpected supabase method ${method} ${url}`);
}

function rowMatches(row: Row, params: URLSearchParams): boolean {
  for (const [column, expr] of params.entries()) {
    if (QUERY_KEYS.has(column)) continue;
    if (!matchesExpr(row, column, expr)) return false;
  }
  return true;
}

function matchesExpr(row: Row, column: string, expr: string): boolean {
  if (expr.startsWith("not.")) return !matchesExpr(row, column, expr.slice(4));
  if (expr.startsWith("eq.")) return row[column] === expr.slice(3);
  if (expr.startsWith("is.")) {
    const value = expr.slice(3);
    if (value === "null") return row[column] == null;
    if (value === "true") return row[column] === true;
    if (value === "false") return row[column] === false;
  }
  if (expr.startsWith("in.(") && expr.endsWith(")")) {
    const values = expr
      .slice(4, -1)
      .split(",")
      .filter((part) => part.length > 0)
      .map((part) => part.replace(/^"|"$/g, ""));
    return values.includes(String(row[column] ?? ""));
  }
  throw new Error(`unsupported postgrest filter ${column}=${expr}`);
}

function project(row: Row, select: string | null): Row {
  if (!select || select.trim() === "*") return clone(row);
  const projected: Row = {};
  for (const column of select.split(",")) {
    const key = column.trim();
    if (!key) continue;
    projected[key] = row[key] ?? null;
  }
  return projected;
}

function readJsonBody(init?: RequestInit): Row {
  const body = init?.body;
  if (typeof body !== "string" || !body) throw new Error("supabase write is missing a JSON body");
  return JSON.parse(body) as Row;
}

function headerValue(init: RequestInit | undefined, name: string): string {
  const headers = init?.headers;
  if (!headers) return "";
  if (typeof (headers as Headers).get === "function") return (headers as Headers).get(name) ?? "";
  const record = headers as Record<string, string>;
  const key = Object.keys(record).find((item) => item.toLowerCase() === name);
  return key ? record[key] : "";
}

function applyInsertDefaults(tableName: string, row: Row, nowIso: () => string): Row {
  if (row.id == null && tableName !== "candidates") row.id = createHash("sha256").update(JSON.stringify(row) + Math.random()).digest("hex").slice(0, 16);
  if (
    row.created_at == null &&
    (tableName === "evaluations" || tableName === "evidence" || tableName === "audit_log" || tableName === "narratives")
  ) {
    row.created_at = nowIso();
  }
  if (row.captured_at == null && tableName === "evidence") row.captured_at = nowIso();
  return row;
}

function compareRows(left: Row, right: Row, column: string, ascending: boolean, nullsFirst: boolean): number {
  const a = left[column];
  const b = right[column];
  const aNull = a == null;
  const bNull = b == null;
  if (aNull || bNull) {
    if (aNull && bNull) return 0;
    if (nullsFirst) return aNull ? -1 : 1;
    return aNull ? 1 : -1;
  }
  const compared = String(a).localeCompare(String(b));
  return ascending ? compared : -compared;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
