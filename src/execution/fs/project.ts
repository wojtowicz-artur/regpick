import path from "node:path";
import { Effect } from "effect";
import { FileSystemError } from "@/core/errors.js";
import type { FileSystemPort } from "./port.js";

// Inherited compiler settings must stay inside the project, even through symlinks.
export function projectFiles(cwd: string, fs: typeof FileSystemPort.Service) {
  return {
    existsSync: fs.existsSync,
    readFile: fs.readFile,
    readConfig: Effect.fnUntraced(function* (file: string) {
      const root = yield* fs.inspectPath(cwd);
      const target = yield* fs.inspectPath(file);
      if (
        !target.regular ||
        target.resolved !== path.resolve(root.resolved, path.relative(cwd, file))
      )
        return yield* new FileSystemError({ message: "Expected an unlinked configuration file." });
      return yield* fs.readFile(target.resolved);
    }),
  };
}

export type ProjectFiles = ReturnType<typeof projectFiles>;
