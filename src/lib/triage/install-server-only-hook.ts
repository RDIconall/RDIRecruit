import { createRequire } from "node:module";
import { dirname, join } from "node:path";

/**
 * Redirect the `server-only` marker to an empty module before any server module
 * loads. Tests import this first so they can execute the real evaluator parser
 * under plain `tsx --test` (the React server condition is not set there).
 */
const nodeRequire = createRequire(__filename);
const Module = nodeRequire("module") as {
  _resolveFilename: (
    request: string,
    parent: unknown,
    isMain: boolean,
    options: unknown,
  ) => string;
};

const emptyModule = join(dirname(__filename), "server-only-empty.ts");
const original = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request === "server-only") return emptyModule;
  return original.call(this, request, parent, isMain, options);
};
