import { createRequire } from "node:module";

/**
 * `server-only` throws when Node loads it outside the Next.js compiler.
 * Grader modules import it for the server graph. Tests that drive those
 * modules install this stub first so the same functions still run.
 */
const nodeRequire = createRequire(import.meta.url);
const Module = nodeRequire("module") as {
  prototype: { require: (id: string) => unknown };
};
const serverOnlyPath = nodeRequire.resolve("server-only");
const original = Module.prototype.require;

Module.prototype.require = function (this: unknown, id: string) {
  if (id === "server-only" || id === serverOnlyPath) return {};
  return original.apply(this, arguments as unknown as [string]);
};
