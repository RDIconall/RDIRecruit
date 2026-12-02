import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Client } from "pg";

/**
 * Spec for the evaluations Data API write.
 *
 * Supabase Postgres grants anon/authenticated INSERT on tables created in
 * public (init script run as the postgres role). Migration 002 then enables
 * RLS with a policy that has no role restriction. This test applies that
 * platform default and every migration in this repo, then attempts the insert
 * the hiring inbox later reads.
 *
 * The test fails while that insert is accepted. It passes once anon and
 * authenticated cannot insert, while service_role still can.
 */

const PG_BIN = "/usr/lib/postgresql/16/bin";
const PORT = 54329;
const DATA_DIR = "/tmp/rdi-evaluations-rls";
const SOCKET_DIR = "/tmp";

function pgBin(name: string): string {
  return path.join(PG_BIN, name);
}

function startCluster(): void {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  execFileSync(pgBin("initdb"), ["-D", DATA_DIR, "--auth=trust", "--username=postgres", "--no-instructions"], {
    stdio: "pipe",
  });
  const started = spawnSync(
    pgBin("pg_ctl"),
    ["-D", DATA_DIR, "-o", `-p ${PORT} -k ${SOCKET_DIR}`, "-w", "-l", path.join(DATA_DIR, "server.log"), "start"],
    { encoding: "utf8" },
  );
  if (started.status !== 0) {
    throw new Error(started.stderr || started.stdout || "pg_ctl start failed");
  }
}

function stopCluster(): void {
  spawnSync(pgBin("pg_ctl"), ["-D", DATA_DIR, "-m", "fast", "-w", "stop"], { stdio: "ignore" });
}

async function connect(): Promise<Client> {
  const client = new Client({ host: SOCKET_DIR, port: PORT, user: "postgres", database: "postgres" });
  await client.connect();
  return client;
}

function migrationFiles(): string[] {
  const dir = path.join(process.cwd(), "supabase", "migrations");
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => path.join(dir, name));
}

test("anon cannot insert a non-string evaluation payload", async (t) => {
  startCluster();
  t.after(() => stopCluster());
  const admin = await connect();
  t.after(() => admin.end().catch(() => undefined));

  // Same grants the Supabase image applies by running
  // migrations/db/init-scripts/00000000000000-initial-schema.sql as postgres
  // (migrations/db/migrate.sh). Tables this repo creates afterwards inherit them.
  await admin.query(`
    create role anon nologin noinherit;
    create role authenticated nologin noinherit;
    create role service_role nologin noinherit bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    create schema if not exists storage;
    create table if not exists storage.buckets (
      id text primary key,
      name text,
      public boolean
    );
    grant all on schema storage to postgres;
  `);

  for (const file of migrationFiles()) {
    const sql = fs.readFileSync(file, "utf8");
    await admin.query(sql);
  }

  await admin.query(`
    insert into jobs (shortcode, title) values ('JOB1', 'Clinical Data Manager');
    insert into candidates (workable_id, job_shortcode, name, disqualified, synced_at)
    values ('cand_existing', 'JOB1', 'Existing Applicant', false, now());
    insert into evaluations (candidate_id, kind, payload)
    values ('cand_existing', 'dig_in', '{"integrity":"Clear"}'::jsonb);
  `);

  const service = await connect();
  t.after(() => service.end().catch(() => undefined));
  await service.query("set role service_role");
  await service.query(
    `insert into evaluations (candidate_id, kind, payload)
     values ('cand_existing', 'dig_in', '{"integrity":"Clear"}'::jsonb)`,
  );

  const anon = await connect();
  t.after(() => anon.end().catch(() => undefined));
  await anon.query("set role anon");
  await assert.rejects(
    () =>
      anon.query(
        `insert into evaluations (candidate_id, kind, payload, created_at)
         values ('cand_existing', 'dig_in', '{"integrity":1}'::jsonb, now() + interval '1 minute')`,
      ),
    (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      assert.match(message, /permission denied|row-level security|new row violates/i);
      return true;
    },
  );

  const authenticated = await connect();
  t.after(() => authenticated.end().catch(() => undefined));
  await authenticated.query("set role authenticated");
  await assert.rejects(
    () =>
      authenticated.query(
        `insert into evaluations (candidate_id, kind, payload, created_at)
         values ('cand_existing', 'verification', '{"read":1,"claims":[]}'::jsonb, now() + interval '2 minutes')`,
      ),
    (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      assert.match(message, /permission denied|row-level security|new row violates/i);
      return true;
    },
  );
});
