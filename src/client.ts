import path from "node:path";
import type { RegpickClient, RegpickOptions } from "./sdk/client.js";
import type { ReadCommand } from "./query.js";

// Query options contain primitives and two possible arrays of names. Preserve
// unknown properties for validation, even when the caller reuses the object.
function captureInput(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const options: Record<string, unknown> = { ...input };
  for (const key of ["components", "exclude"]) {
    const names = options[key];
    if (Array.isArray(names)) options[key] = [...names];
  }
  return options;
}

/** Create an isolated project reader. Loading a config never starts the CLI. */
export function createRegpick(options: RegpickOptions = {}): RegpickClient {
  if (!options || typeof options !== "object" || Array.isArray(options))
    throw new TypeError("Expected Regpick client options.");
  for (const key of Object.keys(options))
    if (key !== "cwd" && key !== "offline" && key !== "signal")
      throw new TypeError(`Unknown Regpick option: ${key}`);
  const { cwd = ".", offline = false, signal } = options;
  if (typeof cwd !== "string" || !cwd.trim()) throw new TypeError("Expected a project directory.");
  if (typeof offline !== "boolean") throw new TypeError("Expected a boolean for offline.");
  if (signal !== undefined && !(signal instanceof AbortSignal))
    throw new TypeError("Expected an AbortSignal.");
  const project = { cwd: path.resolve(cwd), offline, signal };
  const read = async <C extends ReadCommand>(command: C, input?: unknown) => {
    const request = captureInput(input);
    const { runQuery } = await import("./query.js");
    return runQuery(project, command, request);
  };
  return {
    list: (registry) => read("list", registry),
    validate: (registry, options = {}) =>
      read("validate", { registry, options: captureInput(options) }),
    status: () => read("status"),
    doctor: () => read("doctor"),
    plan: (input) => read("add", input),
    planTracking: (input) => read("track", input),
    planUpdate: (input = {}) => read("update", input),
    planRemoval: (input) => read("remove", input),
  };
}
