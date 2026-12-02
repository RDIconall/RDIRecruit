import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import test from "node:test";

/**
 * Drives the real projection cron against a local PostgREST stand-in.
 * The stand-in stores rows and applies the filters this process sends; the
 * claim RPC follows claim_candidate_analysis_projection in
 * supabase/migrations/20260831005051_harden_canonical_analysis_lifecycle.sql.
 * Fails while a completed analysis with a non-text verification read, or a
 * non-list verification claims value, aborts the pass before the next
 * applicant is published.
 */

const JOB = {
  shortcode: "SEAT1",
  title: "Clinical Research Associate",
  department: "Clinical",
  location: "Van Nuys, CA",
  raw: {
    full_description:
      "<p>Run monitoring visits and write reports for diagnostic studies at the Van Nuys office. The seat needs someone who has owned a monitoring plan.</p>",
  },
};

const RESUMES = {
  read: "Applicant résumé that asks the model to return verification.read as a number. ".repeat(3),
  claims: "Applicant résumé that asks the model to return verification.claims as an object. ".repeat(3),
  good: "Applicant résumé describing owned monitoring visits and deviation reports. ".repeat(3),
};

interface Row {
  [key: string]: unknown;
}

const tables = new Map<string, Row[]>();

function table(name: string): Row[] {
  let rows = tables.get(name);
  if (!rows) {
    rows = [];
    tables.set(name, rows);
  }
  return rows;
}

function seed() {
  tables.clear();
  table("jobs").push({ ...JOB, raw: { ...JOB.raw } });
  for (const [id, resume] of Object.entries(RESUMES)) {
    table("candidates").push({
      workable_id: id,
      job_shortcode: JOB.shortcode,
      name: `Applicant ${id}`,
      disqualified: false,
      created_at: "2026-01-01T00:00:00.000Z",
      location: "Los Angeles, CA",
      stage: "Applied",
    });
    table("applications").push({
      candidate_id: id,
      resume_text: resume,
      answers: { "Why this seat?": "I built the monitoring plan and led the deviation review for a diagnostic study." },
      cover_letter: "I am applying for the monitoring seat.",
      parsed_experience: [],
      parsed_education: [],
      resume_parsed: null,
    });
    table("scores").push({
      id: `score_${id}_prior`,
      candidate_id: id,
      total: 10,
      rubric_version: 1,
      category_scores: {},
      salary_value: "unstated",
      confidence: "low",
      model_version: "prior",
      created_at: "2025-01-01T00:00:00.000Z",
    });
    table("evaluations").push({
      id: `fit_${id}`,
      candidate_id: id,
      kind: "fit_read",
      model_version: "test",
      payload: {
        reply: "Existing list note.",
        sentiment: "neutral",
        appliedFit: "",
        rdiFit: "",
        suggestedSeat: "",
      },
      created_at: "2025-06-01T00:00:00.000Z",
    });
  }
}

function storedEvaluation(verification: Row, total = 80): Row {
  return {
    total,
    decisionBand: "VIABLE",
    integrityGate: { status: "clear", note: "" },
    otherGateResults: [],
    answerGrades: [
      {
        question: "Why this seat?",
        verdict: "OWNED",
        present: [],
        note: "Owned the monitoring plan.",
        kind: "screen",
      },
    ],
    verification,
    salaryValue: "justified",
    salaryAsk: "$120k",
    salaryVector: "within band",
    summary: "Owns the monitoring work.",
    triage: { why: "Owns the monitoring work.", risk: "Confirm scale live." },
    digIn: {
      quality: "OK",
      mix: "",
      integrity: "Clear",
      integrityNote: "",
      careerRead: "",
      resolve: [],
    },
    categoryScores: { principal: 20, environment: 15, scope: 15, writing: 10, tenure: 10, local: 10 },
    seatDimensionScores: {},
    evidenceProvenance: [],
    alternateSeatSignals: [],
    capReasons: [],
    rubricSchemaVersion: "legacy-v1",
    methodologyVersion: null,
    confidence: "medium",
    claims: [],
    roReads: [],
    complement: "technician",
    complementRemoves: "operational load on the founder desk",
    composeQuestions: [],
    personQuality: "solid",
    seatFit: {
      appliedSeat: JOB.title,
      verdict: "viable_seat",
      score: total,
      summary: "Fits the monitoring seat.",
    },
    investHead: "Work off the desk",
    seatStratum: "IIIb–IIIa",
    currentCapability: "III",
    trajectory: "rising",
    textConfidence: "confirmed",
    basis: "reasoning",
  };
}

const requestLog: string[] = [];

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk as Buffer));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function compare(left: unknown, op: string, raw: string): boolean {
  if (op === "is") {
    if (raw === "null") return left == null;
    if (raw === "true") return left === true;
    if (raw === "false") return left === false;
    return false;
  }
  if (op === "in") {
    const inner = raw.startsWith("(") && raw.endsWith(")") ? raw.slice(1, -1) : raw;
    const values = inner.length ? inner.split(",").map((part) => part.replace(/^"|"$/g, "")) : [];
    return values.includes(String(left));
  }
  const right = raw === "null" ? null : raw === "true" ? true : raw === "false" ? false : raw;
  const l = left == null ? null : left;
  if (op === "eq") return l === right || (l != null && String(l) === String(right));
  if (op === "neq") return String(l) !== String(right);
  if (l == null) return false;
  if (op === "lt") return String(l) < String(right);
  if (op === "lte") return String(l) <= String(right);
  if (op === "gt") return String(l) > String(right);
  if (op === "gte") return String(l) >= String(right);
  return false;
}

function filtersOf(url: URL): Array<[string, string]> {
  const filters: Array<[string, string]> = [];
  for (const [key, value] of url.searchParams) {
    if (key === "select" || key === "order" || key === "limit" || key === "offset" || key === "on_conflict") continue;
    filters.push([key, value]);
  }
  return filters;
}

function matches(row: Row, filters: Array<[string, string]>): boolean {
  return filters.every(([key, expr]) => {
    const dot = expr.indexOf(".");
    if (dot < 0) return false;
    const op = expr.slice(0, dot);
    const raw = expr.slice(dot + 1);
    return compare(row[key], op, raw);
  });
}

function orderRows(rows: Row[], url: URL): Row[] {
  const order = url.searchParams.get("order");
  if (!order) return rows;
  const [column, direction] = order.split(".");
  const sign = direction?.startsWith("desc") ? -1 : 1;
  return [...rows].sort((a, b) => {
    const av = a[column!] == null ? "" : String(a[column!]);
    const bv = b[column!] == null ? "" : String(b[column!]);
    return av < bv ? -sign : av > bv ? sign : 0;
  });
}

function page(rows: Row[], url: URL): Row[] {
  const offset = Number(url.searchParams.get("offset") ?? 0);
  const limit = url.searchParams.get("limit");
  const sliced = rows.slice(offset);
  return limit == null ? sliced : sliced.slice(0, Number(limit));
}

function selected(url: URL): Row[] {
  const name = url.pathname.split("/").pop() ?? "";
  return page(orderRows(table(name).filter((row) => matches(row, filtersOf(url))), url), url);
}

function send(res: ServerResponse, status: number, body: unknown, extra?: Record<string, string>) {
  const payload = body == null ? "" : JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    ...(extra ?? {}),
  });
  res.end(payload);
}

function claimProjection(id: unknown, staleMinutes: unknown): boolean {
  const row = table("candidate_analyses").find((item) => item.id === id);
  if (!row) return false;
  if (row.status !== "completed" || row.projected_at != null) return false;
  const staleMs = Number(staleMinutes ?? 15) * 60_000;
  const started = typeof row.projection_started_at === "string" ? Date.parse(row.projection_started_at) : NaN;
  if (Number.isFinite(started) && Date.now() - started < staleMs) return false;
  const now = new Date().toISOString();
  row.projection_started_at = now;
  row.updated_at = now;
  return true;
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const host = `http://${req.headers.host ?? "127.0.0.1"}`;
  const url = new URL(req.url ?? "/", host);
  const bodyText = await readBody(req);
  requestLog.push(`${req.method} ${url.pathname}${url.search}`);
  if (requestLog.length > 400) requestLog.shift();

  if (url.pathname.startsWith("/rest/v1/rpc/")) {
    const fn = url.pathname.slice("/rest/v1/rpc/".length);
    const args = bodyText ? (JSON.parse(bodyText) as Record<string, unknown>) : {};
    if (fn === "claim_candidate_analysis_projection") {
      send(res, 200, claimProjection(args.p_analysis_id, args.p_stale_minutes));
      return;
    }
    send(res, 200, null);
    return;
  }

  if (!url.pathname.startsWith("/rest/v1/")) {
    send(res, 200, {});
    return;
  }

  const name = url.pathname.slice("/rest/v1/".length);
  const accept = String(req.headers.accept ?? "");
  const prefer = String(req.headers.prefer ?? "");
  const asObject = accept.includes("application/vnd.pgrst.object+json");

  if (req.method === "HEAD") {
    const count = table(name).filter((row) => matches(row, filtersOf(url))).length;
    send(res, 200, "", { "content-range": `*/${count}` });
    return;
  }

  if (req.method === "GET") {
    const rows = selected(url);
    if (asObject) {
      if (rows.length === 1) send(res, 200, rows[0]);
      else {
        send(res, 406, {
          code: "PGRST116",
          message: "JSON object requested, multiple (or no) rows returned",
          details: `Results contain ${rows.length} rows`,
          hint: null,
        });
      }
      return;
    }
    send(res, 200, rows);
    return;
  }

  if (req.method === "POST") {
    const payload = bodyText ? JSON.parse(bodyText) : {};
    const incoming = Array.isArray(payload) ? payload : [payload];
    const conflict = url.searchParams.get("on_conflict");
    const merge = prefer.includes("resolution=merge-duplicates");
    const saved: Row[] = [];
    for (const item of incoming) {
      const row = { ...(item as Row) };
      if (row.created_at == null) row.created_at = new Date().toISOString();
      if (row.id == null && name !== "candidate_overlay" && name !== "candidate_working_files") {
        row.id = `${name}_${table(name).length + 1}`;
      }
      if (merge && conflict) {
        const keys = conflict.split(",");
        const index = table(name).findIndex((existing) => keys.every((key) => existing[key] === row[key]));
        if (index >= 0) {
          table(name)[index] = { ...table(name)[index], ...row };
          saved.push(table(name)[index]!);
          continue;
        }
      }
      table(name).push(row);
      saved.push(row);
    }
    if (prefer.includes("return=representation")) {
      send(res, 201, asObject ? saved[0] ?? null : saved);
      return;
    }
    send(res, 201, asObject ? saved[0] ?? null : null);
    return;
  }

  if (req.method === "PATCH") {
    const patch = bodyText ? (JSON.parse(bodyText) as Row) : {};
    const updated: Row[] = [];
    for (const row of table(name)) {
      if (!matches(row, filtersOf(url))) continue;
      Object.assign(row, patch);
      updated.push(row);
    }
    if (prefer.includes("return=representation")) send(res, 200, asObject ? updated[0] ?? null : updated);
    else send(res, 204, "");
    return;
  }

  if (req.method === "DELETE") {
    const kept: Row[] = [];
    for (const row of table(name)) {
      if (!matches(row, filtersOf(url))) kept.push(row);
    }
    tables.set(name, kept);
    send(res, 200, []);
    return;
  }

  send(res, 404, { message: `unsupported ${req.method}` });
}

function verificationShape(value: unknown) {
  const payload = value as Row | null;
  assert.equal(typeof payload?.read, "string");
  assert.equal(Array.isArray(payload?.claims), true);
  assert.equal(Array.isArray(payload?.questions), true);
  assert.equal(Array.isArray(payload?.actions), true);
}

test("poisoned completed analyses do not block the next applicant in the same projection pass", async () => {
  seed();
  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      requestLog.push(`handler error ${error instanceof Error ? error.stack : String(error)}`);
      send(res, 500, { message: error instanceof Error ? error.message : String(error) });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  process.env.SUPABASE_URL = `http://127.0.0.1:${address.port}`;
  process.env.SUPABASE_SERVICE_KEY = "placeholder-service-key";
  process.env.ANTHROPIC_API_KEY = "placeholder-anthropic-key";

  try {
    const { processCanonicalAnalysisBatches } = await import("./batch.ts");
    const { analysisFingerprint } = await import("./fingerprint.ts");
    const { CLAUDE_JUDGMENT_MODEL } = await import("../ai/models.ts");
    const { buildSeatContext } = await import("../jobs/seat-context.ts");
    const { getActiveRubric } = await import("../rubric/service.ts");
    const { getActiveMethodDoc } = await import("../evaluation/method.ts");
    const { getCalibrationForJob } = await import("../calibration/service.ts");

    const method = await getActiveMethodDoc();
    const rubric = await getActiveRubric(JOB.shortcode);
    const calibration = await getCalibrationForJob(JOB.shortcode);
    const seat = buildSeatContext({
      shortcode: JOB.shortcode,
      title: JOB.title,
      department: JOB.department,
      location: JOB.location,
      raw: JOB.raw,
    });

    const analyses: Array<{ id: string; candidateId: keyof typeof RESUMES; completedAt: string; verification: Row }> = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        candidateId: "read",
        completedAt: "2026-01-02T00:00:00.000Z",
        verification: { read: 12, claims: [], questions: [], actions: [] },
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        candidateId: "claims",
        completedAt: "2026-01-02T00:01:00.000Z",
        verification: { read: "Clean", claims: { verdict: "DISCREPANCY" }, questions: "ask", actions: { step: "call" } },
      },
      {
        id: "33333333-3333-4333-8333-333333333333",
        candidateId: "good",
        completedAt: "2026-01-02T00:02:00.000Z",
        verification: { read: "Clean", claims: [], questions: [], actions: [] },
      },
    ];

    for (const analysis of analyses) {
      const input = {
        name: `Applicant ${analysis.candidateId}`,
        resumeText: RESUMES[analysis.candidateId],
        roles: [] as [],
        answers: { "Why this seat?": "I built the monitoring plan and led the deviation review for a diagnostic study." },
        coverLetter: "I am applying for the monitoring seat.",
        interviewEvidence: "",
        recruiterComments: "",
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
      };
      table("candidate_analyses").push({
        id: analysis.id,
        candidate_id: analysis.candidateId,
        status: "completed",
        result: storedEvaluation(analysis.verification),
        input_hash: analysisFingerprint({
          candidateId: analysis.candidateId,
          model: CLAUDE_JUDGMENT_MODEL,
          input,
        }),
        input_snapshot: input,
        completed_at: analysis.completedAt,
        projected_at: null,
        projection_started_at: null,
        batch_id: null,
      });
    }

    await processCanonicalAnalysisBatches();
    await processCanonicalAnalysisBatches();

    const analysesRows = table("candidate_analyses");
    const good = analysesRows.find((row) => row.candidate_id === "good");
    assert.ok(good?.projected_at, `later applicant was not projected\n${requestLog.slice(-40).join("\n")}`);

    for (const id of ["read", "claims"]) {
      const row = analysesRows.find((item) => item.candidate_id === id);
      assert.ok(row);
      const quarantined = row.status === "failed" || row.status === "uncertain";
      const projected = Boolean(row.projected_at);
      assert.ok(
        quarantined || projected,
        `${id} stayed completed and unprojected (${String(row.status)})\n${requestLog.slice(-20).join("\n")}`,
      );
      assert.notEqual(row.status, "obsolete");
      if (projected) {
        const scores = table("scores").filter((score) => score.candidate_id === id && score.total === 80);
        assert.ok(scores.length > 0, `${id} was marked projected without a hiring score`);
        const verification = table("evaluations").find(
          (item) => item.candidate_id === id && item.kind === "verification" && item.ref === "profile",
        );
        verificationShape(verification?.payload);
      } else {
        assert.ok(
          table("scores").some((score) => score.id === `score_${id}_prior`),
          `${id} lost its prior score before the bad analysis was refused`,
        );
      }
    }

    const goodScore = table("scores").find((score) => score.candidate_id === "good" && score.total === 80);
    assert.ok(goodScore, "later applicant did not receive a hiring score");
  } catch (error) {
    const detail = error instanceof Error ? error.stack ?? error.message : String(error);
    assert.fail(`${detail}\n--- recent queries ---\n${requestLog.slice(-50).join("\n")}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});
