import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { dirname, join } from "node:path";

// Placeholders only. The product reads these names from the environment
// (src/lib/env.ts) and never receives a real credential from this file.
process.env.WORKABLE_TOKEN = "placeholder-workable-token";
process.env.WORKABLE_SUBDOMAIN = "fixture-account";
process.env.SUPABASE_URL = "http://127.0.0.1:9";
process.env.SUPABASE_SERVICE_KEY = "placeholder-service-key";
delete process.env.WORKABLE_API_KEY;

// tsx loads these modules with CommonJS require(), which selects the default
// export of `server-only` (the file that throws). The react-server condition
// selects the package's empty module instead. Point require at that file —
// the same module Next loads for a Server Component — before importing them.
const nodeRequire = createRequire(import.meta.url);
const serverOnlyEmpty = join(dirname(nodeRequire.resolve("server-only")), "empty.js");
const Module = nodeRequire("module") as { _resolveFilename: (...args: unknown[]) => string };
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function resolveServerOnly(request: unknown, ...rest: unknown[]) {
  if (request === "server-only") return serverOnlyEmpty;
  return resolveFilename.call(this, request, ...rest);
};

interface ServerModules {
  loadTriagePool: (job: string) => Promise<LoadedPool>;
  syncJobsFromWorkable: () => Promise<unknown>;
  homePage: (props: {
    searchParams: Promise<{ job?: string }>;
  }) => Promise<{ props: { pool: LoadedPool } }>;
}

let serverModules: Promise<ServerModules> | undefined;
function loadServerModules(): Promise<ServerModules> {
  if (!serverModules) {
    serverModules = (async () => {
      const loadModule = await import("../src/lib/triage/load.ts");
      const syncModule = await import("../src/lib/sync/workable-sync.ts");
      const pageModule = await import("../src/app/page.tsx");
      return {
        loadTriagePool: loadModule.loadTriagePool as ServerModules["loadTriagePool"],
        syncJobsFromWorkable: syncModule.syncJobsFromWorkable as ServerModules["syncJobsFromWorkable"],
        homePage: pageModule.default as ServerModules["homePage"],
      };
    })();
  }
  return serverModules;
}

const OPEN = "OPENROLE1";
const DRAFT = "DRAFT9SECRET";
const CLOSED = "CLOSED9SECRET";
const OPEN_TITLE = "Published Clinical Associate";
const OPEN_BODY = "Public overview of the published clinical associate role.";
const DRAFT_TITLE = "Unreleased Confidential Counsel";
const DRAFT_BODY = "Confidential compensation band for the unreleased counsel role.";
const DRAFT_STAGE = "Confidential Partner Review";
const CLOSED_TITLE = "Closed Confidential Investigator";
const CLOSED_BODY = "Confidential investigation scope for the closed role.";
const CLOSED_STAGE = "Confidential Closure Review";

const SERVER_TOKEN = `Bearer ${process.env.WORKABLE_TOKEN}`;

interface JobRow {
  shortcode: string;
  title: string;
  status: string;
  department?: string | null;
  location?: string | null;
  raw?: { full_description?: string; description?: string; requirements?: string } | null;
  workable_job_id?: string | null;
  workable_updated_at?: string | null;
  synced_at?: string | null;
}

interface WorkableJobFixture {
  id: string;
  title: string;
  shortcode: string;
  state: string;
  department: string;
  url: string;
  application_url: string;
  shortlink: string;
  location: { location_str: string };
  created_at: string;
  updated_at: string;
  full_description: string;
  stageName: string;
}

interface RecordedRequest {
  raw: string;
  pathname: string;
  usedServerToken: boolean;
}

const tables = new Map<string, JobRow[]>();
const recorded: RecordedRequest[] = [];

const workableJobs = new Map<string, WorkableJobFixture>([
  [
    OPEN,
    {
      id: "job-open",
      title: OPEN_TITLE,
      shortcode: OPEN,
      state: "published",
      department: "Clinical",
      url: "https://fixture-account.workable.com/jobs/open",
      application_url: "https://fixture-account.workable.com/jobs/open/apply",
      shortlink: "https://fixture-account.workable.com/j/OPENROLE1",
      location: { location_str: "Van Nuys, CA" },
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-02-01T00:00:00Z",
      full_description: `<p>${OPEN_BODY}</p>`,
      stageName: "Phone Screen",
    },
  ],
  [
    DRAFT,
    {
      id: "job-draft",
      title: DRAFT_TITLE,
      shortcode: DRAFT,
      state: "draft",
      department: "Legal",
      url: "https://fixture-account.workable.com/jobs/draft",
      application_url: "https://fixture-account.workable.com/jobs/draft/apply",
      shortlink: "https://fixture-account.workable.com/j/DRAFT9SECRET",
      location: { location_str: "Remote" },
      created_at: "2026-03-01T00:00:00Z",
      updated_at: "2026-03-02T00:00:00Z",
      full_description: `<p>${DRAFT_BODY}</p>`,
      stageName: DRAFT_STAGE,
    },
  ],
  [
    CLOSED,
    {
      id: "job-closed",
      title: CLOSED_TITLE,
      shortcode: CLOSED,
      state: "closed",
      department: "Clinical",
      url: "https://fixture-account.workable.com/jobs/closed",
      application_url: "https://fixture-account.workable.com/jobs/closed/apply",
      shortlink: "https://fixture-account.workable.com/j/CLOSED9SECRET",
      location: { location_str: "Van Nuys, CA" },
      created_at: "2026-04-01T00:00:00Z",
      updated_at: "2026-04-02T00:00:00Z",
      full_description: `<p>${CLOSED_BODY}</p>`,
      stageName: CLOSED_STAGE,
    },
  ],
]);

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function header(init: RequestInit | undefined, name: string): string | null {
  const headers = init?.headers;
  if (!headers) return null;
  if (headers instanceof Headers) return headers.get(name);
  if (Array.isArray(headers)) {
    const found = headers.find(([key]) => key.toLowerCase() === name);
    return found ? found[1] : null;
  }
  const record = headers as Record<string, string>;
  const key = Object.keys(record).find((item) => item.toLowerCase() === name);
  return key ? record[key] : null;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body == null ? "" : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function primaryKey(table: string): string {
  if (table === "job_rubrics") return "job_shortcode";
  if (table === "candidates") return "workable_id";
  return "shortcode";
}

function rowsOf(table: string): JobRow[] {
  const existing = tables.get(table);
  if (existing) return existing as JobRow[];
  const created: JobRow[] = [];
  tables.set(table, created);
  return created;
}

function matchFilter(value: unknown, expr: string): boolean {
  if (expr.startsWith("eq.")) return String(value ?? "") === expr.slice(3);
  // postgrest-js neq() — NULL rows are excluded (index.mjs neq()).
  if (expr.startsWith("neq.")) return value != null && String(value) !== expr.slice(4);
  if (expr.startsWith("gte.")) return value != null && String(value) >= expr.slice(4);
  if (expr.startsWith("in.(") && expr.endsWith(")")) {
    const parts = expr
      .slice(4, -1)
      .split(",")
      .filter(Boolean)
      .map((part) => part.replace(/^"|"$/g, ""));
    return parts.includes(String(value ?? ""));
  }
  throw new Error(`unhandled PostgREST filter ${expr}`);
}

function applyQuery(table: string, url: URL): JobRow[] {
  let rows = rowsOf(table).slice();
  for (const [key, expr] of url.searchParams.entries()) {
    if (["select", "order", "offset", "limit", "on_conflict", "columns"].includes(key)) continue;
    rows = rows.filter((row) => matchFilter((row as unknown as Record<string, unknown>)[key], expr));
  }
  const order = url.searchParams.get("order");
  if (order) {
    const [column, direction] = order.split(".");
    rows.sort((a, b) => {
      const left = String((a as unknown as Record<string, unknown>)[column] ?? "");
      const right = String((b as unknown as Record<string, unknown>)[column] ?? "");
      return direction === "desc" ? right.localeCompare(left) : left.localeCompare(right);
    });
  }
  const offset = Number(url.searchParams.get("offset") ?? "0");
  const limit = url.searchParams.get("limit");
  const start = Number.isFinite(offset) ? offset : 0;
  const sliced = rows.slice(start);
  return limit == null ? sliced : sliced.slice(0, Number(limit));
}

function project(rows: JobRow[], url: URL): unknown[] {
  const select = url.searchParams.get("select");
  if (!select || select === "*") return rows;
  const columns = select.split(",").map((column) => column.trim()).filter(Boolean);
  return rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const column of columns) out[column] = (row as unknown as Record<string, unknown>)[column];
    return out;
  });
}

async function handleSupabase(url: URL, init: RequestInit | undefined): Promise<Response> {
  const pathname = url.pathname.replace(/\/$/, "");
  if (pathname.startsWith("/auth/v1") || pathname.startsWith("/realtime/v1")) {
    return jsonResponse({}, 200);
  }
  const table = pathname.replace(/^\/rest\/v1\//, "");
  if (!table || table.includes("/")) return jsonResponse([], 200);
  const method = (init?.method ?? "GET").toUpperCase();
  if (method === "GET" || method === "HEAD") {
    return jsonResponse(project(applyQuery(table, url), url));
  }
  const payload = init?.body ? JSON.parse(String(init.body)) : null;
  if (method === "POST") {
    const incoming = (Array.isArray(payload) ? payload : [payload]) as JobRow[];
    const key = url.searchParams.get("on_conflict") ?? primaryKey(table);
    const stored = rowsOf(table);
    for (const row of incoming) {
      const id = (row as unknown as Record<string, unknown>)[key];
      const index = stored.findIndex((existing) => (existing as unknown as Record<string, unknown>)[key] === id);
      if (index >= 0) stored[index] = { ...stored[index], ...row };
      else stored.push({ ...row });
    }
    return jsonResponse([], 201);
  }
  if (method === "PATCH") {
    const matches = applyQuery(table, url);
    for (const row of matches) Object.assign(row, payload);
    return new Response(null, { status: 204 });
  }
  return jsonResponse([], 200);
}

function jobFromPath(pathname: string): { shortcode: string; kind: "job" | "stages" } | null {
  const match = pathname.match(/^\/spi\/v3\/jobs\/([^/]+)(?:\/(stages))?$/);
  if (!match) return null;
  return { shortcode: decodeURIComponent(match[1]), kind: match[2] ? "stages" : "job" };
}

async function handleWorkable(url: URL, init: RequestInit | undefined, raw: string): Promise<Response> {
  recorded.push({
    raw,
    pathname: url.pathname,
    usedServerToken: header(init, "authorization") === SERVER_TOKEN,
  });
  if (url.pathname === "/spi/v3/jobs") {
    const state = url.searchParams.get("state");
    const jobs = [...workableJobs.values()].filter((job) => !state || job.state === state);
    // The list endpoint omits the posting body. The single-job endpoint returns it.
    return jsonResponse({
      jobs: jobs.map(({ full_description: _body, stageName: _stage, ...summary }) => summary),
      paging: { next: null },
    });
  }
  const target = jobFromPath(url.pathname);
  const job = target ? workableJobs.get(target.shortcode) : undefined;
  if (!target || !job) {
    return jsonResponse({ error: "Not found" }, 404);
  }
  if (target.kind === "stages") {
    return jsonResponse({
      stages: [
        { slug: "applied", name: "Applied", kind: "applied", position: 0 },
        { slug: "secret-review", name: job.stageName, kind: "interview", position: 1 },
      ],
    });
  }
  const { stageName: _stage, ...body } = job;
  return jsonResponse(body);
}

const originalFetch = globalThis.fetch;
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const raw = requestUrl(input);
  const url = new URL(raw);
  if (url.hostname === "fixture-account.workable.com") return handleWorkable(url, init, raw);
  if (url.origin === "http://127.0.0.1:9") return handleSupabase(url, init);
  if (url.hostname.endsWith("clerk.accounts.dev") || url.hostname.endsWith("clerk.com")) {
    return jsonResponse({ errors: [{ message: "unauthorized" }] }, 401);
  }
  return originalFetch(input, init);
};

function resetStore() {
  tables.clear();
  recorded.length = 0;
  rowsOf("jobs").push({
    shortcode: OPEN,
    workable_job_id: "job-open",
    title: OPEN_TITLE,
    status: "published",
    department: "Clinical",
    location: "Van Nuys, CA",
    raw: { full_description: `<p>${OPEN_BODY}</p>` },
    workable_updated_at: "2026-02-01T00:00:00Z",
    synced_at: "2026-02-01T00:00:00Z",
  });
}

function requestsFor(shortcode: string): RecordedRequest[] {
  // Compare the path the HTTP client would request after resolving `.` and `..`.
  // A percent-encoded shortcode is one segment and does not select this role.
  return recorded.filter((request) => jobFromPath(request.pathname)?.shortcode === shortcode);
}

function storedJob(shortcode: string): JobRow | undefined {
  return rowsOf("jobs").find((row) => row.shortcode === shortcode);
}

interface LoadedPool {
  meta: { title: string; jobShortcode: string };
  specMd: string;
  stages: Array<{ name: string; slug: string }>;
  jobs: Array<{ shortcode: string; title: string }>;
}

function violations(pool: LoadedPool, shortcode: string, title: string, body: string, stage: string): string[] {
  const found: string[] = [];
  const hits = requestsFor(shortcode);
  if (hits.length) {
    const paths = hits.map((hit) => `${hit.pathname} serverToken=${hit.usedServerToken}`).join(", ");
    found.push(`Workable was called for ${shortcode}: ${paths}`);
  }
  const row = storedJob(shortcode);
  if (row) found.push(`jobs row stored for ${shortcode} (status ${row.status})`);
  if (row?.raw?.full_description?.includes(body)) {
    found.push(`stored posting still contains the ${shortcode} description after sync`);
  }
  if (pool.meta.title.includes(title)) found.push(`page title is the ${shortcode} title`);
  if (pool.specMd.includes(body)) found.push(`job spec contains the ${shortcode} description`);
  if (pool.stages.some((item) => item.name === stage)) found.push(`pipeline stages include the ${shortcode} stage`);
  if (pool.jobs.some((item) => item.shortcode === shortcode || item.title === title)) {
    found.push(`${shortcode} was added to the job switcher`);
  }
  return found;
}

async function openHiringHome(job: string): Promise<LoadedPool> {
  const { homePage } = await loadServerModules();
  // The page reads `searchParams.job` and passes that string to loadTriagePool.
  const element = await homePage({
    searchParams: Promise.resolve({ job }),
  });
  return element.props.pool;
}

test("a stored published role still loads from the hiring home page", async () => {
  resetStore();
  const pool = await openHiringHome(OPEN);
  assert.equal(pool.meta.title, OPEN_TITLE);
  assert.ok(pool.specMd.includes(OPEN_BODY), "stored posting should still be readable");
  assert.equal(storedJob(DRAFT), undefined);
  assert.equal(requestsFor(DRAFT).length, 0);
  assert.equal(requestsFor(CLOSED).length, 0);
});

test("a caller-chosen draft code is not fetched, saved, or shown", async () => {
  resetStore();
  const pool = await openHiringHome(DRAFT);
  const { syncJobsFromWorkable } = await loadServerModules();
  await syncJobsFromWorkable();
  assert.deepEqual(violations(pool, DRAFT, DRAFT_TITLE, DRAFT_BODY, DRAFT_STAGE), []);
  // The allowlisted role is a different object from the query string. Serving it
  // is fine; serving the draft is not.
  assert.equal(pool.meta.title === DRAFT_TITLE, false);
  assert.equal(pool.specMd.includes(DRAFT_BODY), false);
});

test("a caller-chosen closed code is not fetched, saved, or shown", async () => {
  resetStore();
  const pool = await openHiringHome(CLOSED);
  const { syncJobsFromWorkable } = await loadServerModules();
  await syncJobsFromWorkable();
  assert.deepEqual(violations(pool, CLOSED, CLOSED_TITLE, CLOSED_BODY, CLOSED_STAGE), []);
});

test("a path-shaped job code cannot be normalized onto an unsynced role", async () => {
  resetStore();
  const crafted = `${OPEN}/../${DRAFT}`;
  const pool = await openHiringHome(crafted);
  const { syncJobsFromWorkable } = await loadServerModules();
  await syncJobsFromWorkable();
  assert.deepEqual(violations(pool, DRAFT, DRAFT_TITLE, DRAFT_BODY, DRAFT_STAGE), []);
  assert.equal(
    storedJob(crafted),
    undefined,
    "the crafted code must not be written before the request is refused",
  );
  const normalizedOntoDraft = recorded.filter((request) => jobFromPath(request.pathname)?.shortcode === DRAFT);
  assert.equal(normalizedOntoDraft.length, 0);
});

test("loadTriagePool refuses the same unsynced code the page passes through", async () => {
  resetStore();
  const { loadTriagePool, syncJobsFromWorkable } = await loadServerModules();
  const pool = await loadTriagePool(DRAFT);
  await syncJobsFromWorkable();
  assert.deepEqual(violations(pool, DRAFT, DRAFT_TITLE, DRAFT_BODY, DRAFT_STAGE), []);
});
