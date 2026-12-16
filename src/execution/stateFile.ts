import { Effect, Schema as S } from "effect";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { computeHash } from "@/core/hash.js";
import { statIfPresent, writeAtomic } from "@/execution/fs/files.js";
import { FileSystemError } from "@/core/errors.js";

export function readState<A, I>(
  file: string,
  schema: S.Codec<A, I>,
  guidance = "Check its format and permissions before retrying.",
) {
  const decode = S.decodeUnknownSync(S.fromJsonString(schema));
  return Effect.tryPromise({
    try: async () => {
      const stat = await statIfPresent(file);
      if (!stat) return { value: null, hash: null } as const;
      if (!stat.isFile()) throw new Error(`Expected a regular file: ${file}`);
      // Migration, extra metadata and JSON formatting can change the
      // serialized representation. Bind writes to the original bytes.
      const bytes = await readFile(file);
      return { value: decode(bytes.toString("utf8")), hash: computeHash(bytes) };
    },
    catch: (cause) =>
      new FileSystemError({
        message: `Cannot read ${file}. ${guidance}`,
        cause,
      }),
  });
}

export const serializeState = (value: unknown) => JSON.stringify(value, null, 2);

// Publish exactly the bytes that were checked against the recovery reader.
export function checkedBytes<A, I>(schema: S.Codec<A, I>, message: string) {
  const decode = S.decodeUnknownSync(S.fromJsonString(schema));
  return (value: A) =>
    Effect.try({
      try: () => {
        const text = serializeState(value);
        decode(text);
        return Buffer.from(text);
      },
      catch: (cause) => new FileSystemError({ message, cause }),
    });
}

// Keep the previous state intact until the complete replacement is on disk.
export function writeState(
  file: string,
  bytes: Uint8Array,
  expectedHash: string | null,
  journalId?: string,
) {
  return Effect.tryPromise({
    try: async () => {
      // A project may itself be reached through a symlink. Never follow
      // a symlink at the final state filename.
      const directory = await realpath(path.dirname(file));
      const target = path.join(directory, path.basename(file));
      await writeAtomic(target, bytes, {
        expectedHash,
        journalId,
      });
    },
    catch: (cause) => new FileSystemError({ message: `Failed to write ${file}`, cause }),
  });
}
