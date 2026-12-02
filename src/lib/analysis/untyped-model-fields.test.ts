import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * npm test does not set the react-server export condition, and the hiring
 * modules these cases import are marked server-only. Re-run them under that
 * condition so the assertions, not the marker package, decide the result.
 * NODE_TEST_CONTEXT is cleared because a nested `node --test` otherwise skips
 * the files and exits 0.
 */
test("untyped verification fields do not stall hiring projection", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "--test",
      path.join(root, "src/lib/analysis/untyped-model-fields.unit-test.ts"),
      path.join(root, "src/lib/analysis/untyped-model-fields.queue-test.ts"),
    ],
    { cwd: root, encoding: "utf8", env, timeout: 60_000 },
  );
  assert.equal(result.status, 0, `${result.stdout ?? ""}\n${result.stderr ?? ""}`);
});
