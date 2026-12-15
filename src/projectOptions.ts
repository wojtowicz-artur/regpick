import { projectPath } from "./execution/fs/projectPath.js";
import type { RegpickOptions } from "./sdk/client.js";

export function projectOptions(options: RegpickOptions) {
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
  return { cwd: projectPath(cwd), offline, signal };
}

export type ProjectContext = ReturnType<typeof projectOptions>;
