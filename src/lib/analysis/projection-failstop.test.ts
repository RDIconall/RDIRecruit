import Module from "node:module";
import assert from "node:assert/strict";
import test from "node:test";

/**
 * Spec for the projection fail-stop.
 *
 * These tests fail while one completed analysis whose stored result throws
 * still aborts the whole publication pass and is released back to the front of
 * the completed queue. They pass once that row is quarantined (failed or
 * uncertain, with the error) and later completed analyses in the same pass are
 * still published.
 */

type Row = Record<string, unknown>;

interface Filter {
  op: "eq" | "is" | "in" | "lt" | "lte" | "gt" | "gte" | "neq";
  column: string;
  value: unknown;
}

interface Result {
  data: unknown;
  error: { message: string } | null;
  count?: number | null;
}

const tables = new Map<string, Row[]>();
const claimOrder: string[] = [];

const PRIMARY_KEY: Record<string, string> = {
  candidates: "workable_id",
  jobs: "shortcode",
  candidate_overlay: "candidate_id",
  candidate_working_files: "candidate_id",
};

function rowsOf(table: string): Row[] {
  let rows = tables.get(table);
  if (!rows) {
    rows = [];
    tables.set(table, rows);
  }
  return rows;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function matches(row: Row, filters: Filter[]): boolean {
  return filters.every((filter) => {
    const value = row[filter.column];
    if (filter.op === "eq" || filter.op === "is") return value === filter.value;
    if (filter.op === "neq") return value !== filter.value;
    if (filter.op === "in") return (filter.value as unknown[]).includes(value);
    if (value == null) return false;
    if (filter.op === "lt") return value < (filter.value as never);
    if (filter.op === "lte") return value <= (filter.value as never);
    if (filter.op === "gt") return value > (filter.value as never);
    if (filter.op === "gte") return value >= (filter.value as never);
    return false;
  });
}

/**
 * Claim predicate from claim_candidate_analysis_projection
 * (supabase/migrations/20260831005051_harden_canonical_analysis_lifecycle.sql).
 * postgrest-js 2.108.1 only serializes filters; Postgres applies this function.
 */
function claimProjection(id: string, staleMinutes: number): boolean {
  const row = rowsOf("candidate_analyses").find((item) => item.id === id);
  if (!row) return false;
  if (row.status !== "completed" || row.projected_at != null) return false;
  const started = row.projection_started_at;
  const fresh =
    typeof started === "string" &&
    new Date(started).getTime() >= Date.now() - staleMinutes * 60_000;
  if (fresh) return false;
  const now = new Date().toISOString();
  row.projection_started_at = now;
  row.updated_at = now;
  claimOrder.push(id);
  return true;
}

class Query implements PromiseLike<Result> {
  private op: "select" | "insert" | "update" | "delete" | "upsert" | null = null;
  private filters: Filter[] = [];
  private payload: Row | Row[] | null = null;
  private orders: Array<{ column: string; ascending: boolean }> = [];
  private limitCount: number | null = null;
  private rangeFrom: number | null = null;
  private rangeTo: number | null = null;
  private cardinality: "many" | "single" | "maybe" = "many";
  private head = false;
  private onConflict: string | null = null;
  private done: Promise<Result> | null = null;

  constructor(private readonly table: string) {}

  select(_columns?: string, options?: { head?: boolean; count?: string }) {
    if (this.op == null) this.op = "select";
    if (options?.head) this.head = true;
    return this;
  }

  insert(payload: Row | Row[]) {
    this.op = "insert";
    this.payload = payload;
    return this;
  }

  update(payload: Row) {
    this.op = "update";
    this.payload = payload;
    return this;
  }

  upsert(payload: Row | Row[], options?: { onConflict?: string }) {
    this.op = "upsert";
    this.payload = payload;
    this.onConflict = options?.onConflict ?? null;
    return this;
  }

  delete() {
    this.op = "delete";
    return this;
  }

  eq(column: string, value: unknown) {
    this.filters.push({ op: "eq", column, value });
    return this;
  }

  is(column: string, value: unknown) {
    this.filters.push({ op: "is", column, value });
    return this;
  }

  in(column: string, value: unknown[]) {
    this.filters.push({ op: "in", column, value });
    return this;
  }

  lt(column: string, value: unknown) {
    this.filters.push({ op: "lt", column, value });
    return this;
  }

  lte(column: string, value: unknown) {
    this.filters.push({ op: "lte", column, value });
    return this;
  }

  gt(column: string, value: unknown) {
    this.filters.push({ op: "gt", column, value });
    return this;
  }

  gte(column: string, value: unknown) {
    this.filters.push({ op: "gte", column, value });
    return this;
  }

  neq(column: string, value: unknown) {
    this.filters.push({ op: "neq", column, value });
    return this;
  }

  order(column: string, options?: { ascending?: boolean }) {
    this.orders.push({ column, ascending: options?.ascending !== false });
    return this;
  }

  limit(count: number) {
    this.limitCount = count;
    return this;
  }

  range(from: number, to: number) {
    this.rangeFrom = from;
    this.rangeTo = to;
    return this;
  }

  single() {
    this.cardinality = "single";
    return this;
  }

  maybeSingle() {
    this.cardinality = "maybe";
    return this;
  }

  then<TResult1 = Result, TResult2 = never>(
    onFulfilled?: ((value: Result) => TResult1 | PromiseLike<TResult1>) | null,
    onRejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    this.done ??= this.execute();
    return this.done.then(onFulfilled, onRejected);
  }

  private execute(): Promise<Result> {
    try {
      return Promise.resolve(this.run());
    } catch (error) {
      return Promise.reject(error);
    }
  }

  private run(): Result {
    const op = this.op ?? "select";
    if (op === "select") return this.finishSelect(this.selected());
    if (op === "delete") {
      const kept = rowsOf(this.table).filter((row) => !matches(row, this.filters));
      tables.set(this.table, kept);
      return { data: null, error: null };
    }
    if (op === "update") {
      const selected = this.selected();
      for (const row of selected) Object.assign(row, this.payload);
      return this.finishSelect(selected);
    }
    if (op === "insert") return this.finishSelect(this.writeInsert(false));
    return this.finishSelect(this.writeInsert(true));
  }

  private selected(): Row[] {
    let rows = rowsOf(this.table).filter((row) => matches(row, this.filters));
    for (const order of this.orders) {
      rows = [...rows].sort((left, right) => {
        const a = left[order.column];
        const b = right[order.column];
        if (a == null && b == null) return 0;
        if (a == null) return 1;
        if (b == null) return -1;
        if (a < (b as never)) return order.ascending ? -1 : 1;
        if (a > (b as never)) return order.ascending ? 1 : -1;
        return 0;
      });
    }
    if (this.rangeFrom != null && this.rangeTo != null) {
      rows = rows.slice(this.rangeFrom, this.rangeTo + 1);
    }
    if (this.limitCount != null) rows = rows.slice(0, this.limitCount);
    return rows;
  }

  private writeInsert(merge: boolean): Row[] {
    const incoming = (Array.isArray(this.payload) ? this.payload : [this.payload ?? {}]).map((row) =>
      clone(row),
    );
    const stored = rowsOf(this.table);
    const conflict = (this.onConflict ?? PRIMARY_KEY[this.table] ?? "id").split(",");
    const written: Row[] = [];
    for (const row of incoming) {
      if (row.id == null && conflict[0] === "id") row.id = crypto.randomUUID();
      if (row.created_at == null) row.created_at = new Date().toISOString();
      const existing = merge
        ? stored.find((item) => conflict.every((key) => item[key] === row[key] && row[key] != null))
        : undefined;
      if (existing) {
        Object.assign(existing, row);
        written.push(existing);
      } else {
        stored.push(row);
        written.push(row);
      }
    }
    return written;
  }

  private finishSelect(rows: Row[]): Result {
    if (this.head) return { data: null, error: null, count: rows.length };
    if (this.cardinality === "many") return { data: rows.map((row) => clone(row)), error: null };
    if (rows.length > 1 && this.cardinality === "single") {
      return { data: null, error: { message: `expected 1 row from ${this.table}, got ${rows.length}` } };
    }
    return { data: rows[0] ? clone(rows[0]) : null, error: null };
  }
}

function createClient() {
  return {
    from(table: string) {
      return new Query(table);
    },
    rpc(name: string, args: Record<string, unknown>) {
      if (name !== "claim_candidate_analysis_projection") {
        return Promise.resolve({ data: null, error: { message: `unexpected rpc ${name}` } });
      }
      const claimed = claimProjection(String(args.p_analysis_id), Number(args.p_stale_minutes ?? 15));
      return Promise.resolve({ data: claimed, error: null });
    },
  };
}

// tsx loads this file as CommonJS. Stub the two modules the projection path
// imports before any of that code is loaded. server-only's default export
// throws outside Next's react-server condition (empty.js is a no-op there).
// The Supabase client only serializes filters; this stand-in applies them.
const originalLoad = Module._load as (
  request: string,
  parent: NodeModule | null,
  isMain: boolean,
) => unknown;
(Module as unknown as { _load: typeof originalLoad })._load = function load(
  request: string,
  parent: NodeModule | null,
  isMain: boolean,
) {
  if (request === "server-only") return {};
  if (request === "@supabase/supabase-js") return { createClient };
  return originalLoad(request, parent, isMain);
};

delete process.env.CRON_SECRET;
delete process.env.WORKABLE_TOKEN;
delete process.env.WORKABLE_API_KEY;
process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_KEY = "test-service-key-placeholder";
process.env.ANTHROPIC_API_KEY = "test-anthropic-key-placeholder";

function resetDb() {
  tables.clear();
  claimOrder.length = 0;
}

const JOB = "BILLING";
const RESUME =
  "Owned the monthly billing close for a diagnostics lab, reconciled payer denials, and wrote the audit response.";

function seedJob() {
  rowsOf("jobs").push({
    shortcode: JOB,
    title: "Billing Coordinator",
    department: null,
    location: "Van Nuys, CA",
    status: "published",
    raw: { full_description: "<p>Own billing operations for the CRO, including the close and the audit response.</p>" },
  });
}

function seedCandidate(id: string, name: string) {
  rowsOf("candidates").push({
    workable_id: id,
    name,
    job_shortcode: JOB,
    disqualified: false,
    created_at: "2026-01-01T00:00:00.000Z",
    stage: "Applied",
    location: "Los Angeles, CA",
    raw: {},
  });
  rowsOf("applications").push({
    candidate_id: id,
    resume_text: `${RESUME} Candidate ${id}.`,
    resume_parsed: null,
    parsed_experience: [],
    parsed_education: [],
    answers: { "Why this seat?": "I owned the billing close and the audit response." },
    cover_letter: null,
    resume_storage_path: null,
    resume_url: null,
  });
}

const WEIGHTS = {
  principal: 25,
  environment: 20,
  scope: 20,
  writing: 15,
  tenure: 10,
  local: 10,
};

function evaluatorInput() {
  return {
    name: "Applicant",
    resumeText: RESUME,
    roles: [],
    answers: { "Why this seat?": "I owned the billing close and the audit response." },
    seat: {
      jobTitle: "Billing Coordinator",
      seatStratum: "IIb–IIa",
      jdSummary: "Own billing operations.",
      categoryLabels: {
        principal: "Principal",
        environment: "Environment",
        scope: "Scope",
        writing: "Writing",
        tenure: "Tenure",
        local: "Local",
      },
    },
    weights: WEIGHTS,
  };
}

function modelMessage(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    stop_reason: "end_turn" as const,
  };
}

function usableModelJson(overrides: Record<string, unknown> = {}) {
  return {
    summary: "Owns the billing close and the audit response.",
    categoryScores: {
      principal: 20,
      environment: 16,
      scope: 16,
      writing: 12,
      tenure: 8,
      local: 8,
    },
    answerGrades: [{ question: "Why this seat?", verdict: "OWNED", note: "Cited the close." }],
    integrityGate: { status: "clear", note: "" },
    otherGateResults: [],
    verification: { read: "Clean", claims: [] },
    triage: { why: "Owns the billing close and the audit response.", risk: "Confirm the close size." },
    salaryAsk: "$120k",
    salaryValue: "justified",
    ...overrides,
  };
}

/**
 * Same input assembly scoreCandidate hashes before it reads the stored result
 * (src/lib/scoring/run-score.ts). Empty roles and education make the private
 * career-span helper return null, which is what this fixture stores.
 */
async function projectionInputHash(candidateId: string): Promise<string> {
  const { getServiceSupabase } = await import("../supabase/server.ts");
  const { analysisFingerprint } = await import("./fingerprint.ts");
  const { CLAUDE_JUDGMENT_MODEL } = await import("../ai/models.ts");
  const { loadInterviewEvidenceText, loadRecruiterCommentsText } = await import("../sync/rescore.ts");
  const { getWorkingFile } = await import("../triage/store.ts");
  const { getActiveMethodDoc } = await import("../evaluation/method.ts");
  const { getActiveRubric } = await import("../rubric/service.ts");
  const { getCalibrationForJob } = await import("../calibration/service.ts");
  const { getJobRubric } = await import("../rubric/store.ts");
  const { buildSeatContext } = await import("../jobs/seat-context.ts");

  const supabase = getServiceSupabase();
  const { data: candidate } = await supabase.from("candidates").select("*").eq("workable_id", candidateId).single();
  if (!candidate) throw new Error(`missing candidate ${candidateId}`);
  const { data: applicationRows } = await supabase
    .from("applications")
    .select("*")
    .eq("candidate_id", candidateId)
    .limit(1);
  const application = (applicationRows as Row[] | null)?.[0] ?? null;
  const resumeReview = (application?.resume_parsed ?? null) as { roles?: unknown[] } | null;
  const experience = resumeReview?.roles?.length ? resumeReview.roles : ((application?.parsed_experience as unknown[]) ?? []);
  const resumeText =
    (application?.resume_text as string | undefined) ?? JSON.stringify(application?.parsed_experience ?? []);
  const answers = (application?.answers ?? {}) as Record<string, string>;
  const interviewEvidence = await loadInterviewEvidenceText(candidateId);
  const recruiterComments = await loadRecruiterCommentsText(candidateId);
  const workingFile = await getWorkingFile(candidateId);
  const workspaceTranscript = workingFile?.workspace.transcript?.trim() ?? "";
  const correctionContext = (workingFile?.workspace.corrections ?? [])
    .map((item) => `${item.reviewerLabel ?? "Reviewer"}: ${item.text}`)
    .join("\n");
  const replyContext = Object.entries(workingFile?.workspace.replies ?? {})
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n");
  const [method, rubric, calibration] = await Promise.all([
    getActiveMethodDoc(),
    getActiveRubric((candidate as Row).job_shortcode as string),
    getCalibrationForJob((candidate as Row).job_shortcode as string),
  ]);
  await getJobRubric((candidate as Row).job_shortcode as string);
  const { data: jobRow } = await supabase
    .from("jobs")
    .select("title, department, location, raw")
    .eq("shortcode", (candidate as Row).job_shortcode as string)
    .maybeSingle();
  const seat = buildSeatContext({
    shortcode: ((candidate as Row).job_shortcode as string) ?? null,
    title: (jobRow as Row | null)?.title as string,
    department: (jobRow as Row | null)?.department as string | null,
    location: (jobRow as Row | null)?.location as string | null,
    raw: (jobRow as Row | null)?.raw as Record<string, unknown> | null,
  });
  return analysisFingerprint({
    candidateId,
    model: CLAUDE_JUDGMENT_MODEL,
    input: {
      name: ((candidate as Row).name as string) ?? "Candidate",
      resumeText,
      roles: experience,
      answers,
      coverLetter: application?.cover_letter,
      interviewEvidence: [interviewEvidence, workspaceTranscript].filter(Boolean).join("\n\n"),
      recruiterComments: [recruiterComments, correctionContext, replyContext].filter(Boolean).join("\n"),
      publicProfile: null,
      seat,
      weights: rubric.weights,
      dimensions: rubric.dimensions,
      rubricSchemaVersion: rubric.schemaVersion,
      method: method.markdown,
      methodologyVersion: method.version,
      rubricGuidance: rubric.rawMd,
      globalCalibration: calibration.global,
      roleCalibration: calibration.role,
      careerContext: null,
    },
  });
}

function analysisRow(id: string, candidateId: string, completedAt: string, result: unknown, inputHash: string): Row {
  return {
    id,
    candidate_id: candidateId,
    input_hash: inputHash,
    status: "completed",
    trigger: "candidate_created",
    model: "claude-sonnet-5",
    input_snapshot: evaluatorInput(),
    result,
    error: null,
    batch_id: "batch-test",
    attempt_count: 1,
    requested_at: completedAt,
    completed_at: completedAt,
    projected_at: null,
    projection_started_at: null,
  };
}

function analysis(id: string): Row | undefined {
  return rowsOf("candidate_analyses").find((row) => row.id === id);
}

function scoresFor(candidateId: string): Row[] {
  return rowsOf("scores").filter((row) => row.candidate_id === candidateId);
}

async function tickCron() {
  const { NextRequest } = await import("next/server");
  const { GET } = await import("../../app/api/cron/analysis-batches/route.ts");
  const response = await GET(new NextRequest("http://localhost/api/cron/analysis-batches"));
  const body = (await response.json()) as { ok?: boolean; error?: string };
  return { status: response.status, body };
}

test("a stored model result the decision writer cannot read blocks every newer hiring read", async () => {
  resetDb();

  const { parseEvaluatorMessage } = await import("../scoring/evaluator.ts");
  const { decisionReadFromEvaluation } = await import("./decision.ts");

  const poisonResult = parseEvaluatorMessage(
    modelMessage(usableModelJson({ verification: { read: "Clean", claims: [null] } })),
    evaluatorInput() as never,
  );
  assert.ok(poisonResult, "parser stored a usable model result with a null verification claim");
  assert.throws(
    () => decisionReadFromEvaluation(poisonResult, false, "claude-sonnet-5"),
    /verdict|toLowerCase|claims/,
    "decision writer throws when it reads that stored result",
  );

  const goodResult = parseEvaluatorMessage(modelMessage(usableModelJson()), evaluatorInput() as never);
  assert.ok(goodResult);
  assert.doesNotThrow(() => decisionReadFromEvaluation(goodResult, false, "claude-sonnet-5"));

  seedJob();
  seedCandidate("cand-poison", "Poison Applicant");
  seedCandidate("cand-later", "Later Applicant");
  const poisonHash = await projectionInputHash("cand-poison");
  const laterHash = await projectionInputHash("cand-later");
  const poisonId = "00000000-0000-4000-8000-000000000001";
  const laterId = "00000000-0000-4000-8000-000000000002";
  rowsOf("candidate_analyses").push(
    analysisRow(poisonId, "cand-poison", "2026-01-01T00:00:00.000Z", poisonResult, poisonHash),
    analysisRow(laterId, "cand-later", "2026-01-02T00:00:00.000Z", goodResult, laterHash),
  );

  const first = await tickCron();
  assert.equal(
    first.status,
    200,
    `cron returned ${first.status} ${first.body.error ?? ""}; claims=${claimOrder.join(",")}; poison=${analysis(poisonId)?.status}/${analysis(poisonId)?.projection_started_at}; laterProjected=${analysis(laterId)?.projected_at}`,
  );
  assert.equal(claimOrder[0], poisonId, "the oldest completed row is claimed first");
  assert.ok(analysis(laterId)?.projected_at, "the newer completed analysis is published in the same pass");
  assert.ok(scoresFor("cand-later").length > 0, "the newer hiring read is written");
  const poison = analysis(poisonId);
  assert.ok(
    poison?.status === "failed" || poison?.status === "uncertain",
    `poison row stays on the completed queue (${poison?.status})`,
  );
  assert.equal(typeof poison?.error, "string");
  assert.ok((poison?.error as string).length > 0);

  claimOrder.length = 0;
  const second = await tickCron();
  assert.equal(second.status, 200, second.body.error ?? "");
  assert.ok(!claimOrder.includes(poisonId), "the quarantined row is not claimed again");
  assert.equal(analysis(poisonId)?.status, poison?.status);
  assert.ok(analysis(laterId)?.projected_at);
});

test("a stored result that throws while scanning fit reads blocks the same publication pass", async () => {
  resetDb();
  const { parseEvaluatorMessage } = await import("../scoring/evaluator.ts");

  const poisonResult = parseEvaluatorMessage(
    modelMessage(
      usableModelJson({
        summary: 12,
        triage: { why: 12, risk: "Confirm the close size." },
      }),
    ),
    evaluatorInput() as never,
  );
  const goodResult = parseEvaluatorMessage(modelMessage(usableModelJson()), evaluatorInput() as never);
  assert.ok(poisonResult);
  assert.ok(goodResult);
  assert.equal(typeof (poisonResult.triage.why as unknown), "number");

  seedJob();
  seedCandidate("cand-poison-why", "Numeric Why");
  seedCandidate("cand-later-why", "Later Why");
  const poisonHash = await projectionInputHash("cand-poison-why");
  const laterHash = await projectionInputHash("cand-later-why");
  const poisonId = "00000000-0000-4000-8000-000000000011";
  const laterId = "00000000-0000-4000-8000-000000000012";
  rowsOf("candidate_analyses").push(
    analysisRow(poisonId, "cand-poison-why", "2026-01-01T00:00:00.000Z", poisonResult, poisonHash),
    analysisRow(laterId, "cand-later-why", "2026-01-02T00:00:00.000Z", goodResult, laterHash),
  );

  const first = await tickCron();
  assert.equal(
    first.status,
    200,
    `cron returned ${first.status} ${first.body.error ?? ""}; poison=${analysis(poisonId)?.status}; laterProjected=${analysis(laterId)?.projected_at}`,
  );
  assert.ok(analysis(laterId)?.projected_at, "a later completed analysis is still published");
  assert.ok(scoresFor("cand-later-why").length > 0);
  const poison = analysis(poisonId);
  assert.ok(poison?.status === "failed" || poison?.status === "uncertain");
  assert.equal(typeof poison?.error, "string");

  const second = await tickCron();
  assert.equal(second.status, 200, second.body.error ?? "");
  assert.notEqual(analysis(poisonId)?.status, "completed");
});
