/**
 * Node's default export condition loads server-only/index.js, which throws.
 * Next 16.2.9 resolves the package with the react-server condition
 * (webpack-config.js reactServerConditionNames) and gets empty.js, the file
 * the package ships for that condition. Tests of server modules need the same
 * file or grade-log.ts cannot load outside the Next bundler.
 */
const Module = require("module");
const path = require("path");

// Synchronous grading refuses to call the model unless this name is set.
// The test replaces the client method, so the value is never sent anywhere.
if (!process.env.ANTHROPIC_API_KEY) {
  process.env.ANTHROPIC_API_KEY = "placeholder-not-a-credential";
}

const empty = path.join(__dirname, "../../../node_modules/server-only/empty.js");
const original = Module._resolveFilename;

Module._resolveFilename = function (request, parent, isMain, options) {
  if (request === "server-only") return empty;
  return original.call(this, request, parent, isMain, options);
};
