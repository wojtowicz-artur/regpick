import { realpathSync } from "node:fs";
import path from "node:path";

// A child process sees the physical cwd, even when its parent supplied an alias.
export function projectPath(cwd: string) {
  const absolute = path.resolve(cwd);
  try {
    return realpathSync(absolute);
  } catch {
    // Preserve normal command diagnostics for missing or inaccessible directories.
    return absolute;
  }
}
