import path from "node:path";
import { mkdir, readdir, readFile, realpath } from "node:fs/promises";
import { projectMutation } from "./mutation.js";
import { Effect } from "effect";
import { FileSystemError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import { decodeUtf8 } from "@/core/text.js";
import { BASE_DIRECTORY } from "@/domain/models/state.js";
import { statIfPresent, writeAtomic } from "./fs/files.js";

const baseName = /^[a-f0-9]{64}$/;

async function baseDirectory(cwd: string, create: boolean) {
  let folder = await realpath(cwd);
  for (const segment of BASE_DIRECTORY.split("/")) {
    folder = path.join(folder, segment);
    if (create) {
      try {
        await mkdir(folder, { mode: 0o700 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    const stat = await statIfPresent(folder);
    if (!stat && !create) return;
    if (!stat?.isDirectory() || (await realpath(folder)) !== folder)
      throw new Error("Expected an unlinked directory at " + folder + ".");
  }
  return folder;
}

async function basePath(cwd: string, hash: string, create: boolean) {
  if (!baseName.test(hash)) throw new Error("Invalid base hash.");
  const folder = await baseDirectory(cwd, create);
  return folder && path.join(folder, hash);
}

// Inventory names only. Extra files are not proof that their contents are
// valid or that another branch no longer needs them.
export const portableBaseNames = (cwd: string) =>
  Effect.tryPromise(async () => {
    const folder = await baseDirectory(cwd, false);
    if (!folder) return [];
    const entries = await readdir(folder, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && baseName.test(entry.name))
      .map((entry) => entry.name);
  }).pipe(Effect.orElseSucceed(() => undefined));

async function verified(file: string, hash: string) {
  const stat = await statIfPresent(file);
  if (!stat) return;
  if (!stat.isFile() || (await realpath(file)) !== file)
    throw new Error("Expected a regular base file.");
  const bytes = await readFile(file);
  if (computeHash(bytes) !== hash)
    throw new Error("Checksum mismatch. Restore the original base from source control.");
  return decodeUtf8(bytes);
}

function access<A>(hash: string, operation: () => Promise<A>) {
  return {
    try: operation,
    catch: (cause: unknown) =>
      new FileSystemError({
        message:
          "Cannot verify portable base " +
          (hash.match(/^[a-f0-9]{64}$/)?.[0] ?? "hash") +
          ". " +
          (cause instanceof Error ? cause.message : "Check the project directory."),
        cause,
      }),
  };
}

export const readPortableBase = (cwd: string, hash: string) =>
  Effect.tryPromise(
    access(hash, async () => {
      const file = await basePath(cwd, hash, false);
      return file ? verified(file, hash) : undefined;
    }),
  );

export const writePortableBase = (cwd: string, hash: string, content: string) =>
  projectMutation(
    access(hash, async () => {
      if (computeHash(content) !== hash)
        throw new Error("Incoming registry content does not match the recorded hash.");
      const file = await basePath(cwd, hash, true);
      if (!file) throw new Error("Cannot create the portable base directory.");
      // Content-addressed entries are immutable. Never repair, replace or delete
      // a pre-existing file, even if an old checkout contains an invalid entry.
      if ((await verified(file, hash)) !== undefined) return;
      await writeAtomic(file, content, { expectedHash: null, mode: 0o600 });
    }),
  );
