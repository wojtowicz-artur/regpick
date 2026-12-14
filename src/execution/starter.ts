import { mkdir, rmdir } from "node:fs/promises";
import path from "node:path";
import { Effect } from "effect";
import { FileSystemError, ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import { FileSystemPort } from "./fs/port.js";

export const prepareStarter = (cwd: string, name: string, files: Record<string, string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const parent = yield* fs.inspectPath(cwd);
    if (!parent.exists || !(yield* fs.stat(parent.resolved)).isDirectory())
      return yield* new ValidationError({
        message: "Choose an existing parent directory with --cwd.",
      });
    const root = parent.resolved;
    const directory = path.resolve(root, name);
    if (
      path.dirname(directory) !== root ||
      Object.keys(files).some((key) => path.dirname(path.resolve(directory, key)) !== directory)
    )
      return yield* new ValidationError({ message: "Invalid starter path." });
    if (yield* fs.pathExists(directory))
      return yield* new ValidationError({ message: "Destination already exists: " + directory });
    const write = Effect.gen(function* () {
      // Exclusive mkdir also rejects a directory or link created during confirmation.
      yield* Effect.tryPromise({
        try: () => mkdir(directory),
        catch: () =>
          new FileSystemError({
            message: "Cannot create " + directory + ". Choose a new directory.",
          }),
      });
      const created = new Map<string, string>();
      const publish = Effect.gen(function* () {
        for (const [key, content] of Object.entries(files)) {
          const file = path.join(directory, key);
          yield* fs.writeFile(file, content, { expectedHash: null });
          created.set(file, computeHash(content));
        }
      });
      yield* publish.pipe(
        Effect.onError(() =>
          Effect.gen(function* () {
            // Only roll back our own unchanged files. Never recursively delete a project.
            for (const [file, hash] of created)
              yield* fs
                .removeProjectFile(directory, file, hash, { expectedPath: file })
                .pipe(Effect.ignore);
            yield* Effect.tryPromise({
              try: () => rmdir(directory),
              catch: () => undefined,
            }).pipe(Effect.ignore);
          }),
        ),
      );
    });
    return { directory, write };
  });
