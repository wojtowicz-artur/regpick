import { Effect, Schema as S } from "effect";
import { readFile } from "node:fs/promises";
import { statIfPresent, writeAtomic } from "@/interfaces/fs/files.js";
import { FileSystemError } from "@/core/errors.js";

export function readState<A, I>(file: string, schema: S.Schema<A, I>) {
  const decode = S.decodeUnknownSync(S.parseJson(schema), { onExcessProperty: "preserve" });
  return Effect.tryPromise({
    try: async () => {
      const stat = await statIfPresent(file);
      if (!stat) return null;
      if (!stat.isFile()) throw new Error(`Expected a regular file: ${file}`);
      return decode(await readFile(file, "utf8"));
    },
    catch: (cause) =>
      new FileSystemError({
        message: `Cannot read ${file}. Check its format and permissions before retrying.`,
        cause,
      }),
  });
}

// Keep the previous state intact until the complete replacement is on disk.
export function writeState(file: string, value: unknown) {
  return Effect.tryPromise({
    try: () => writeAtomic(file, JSON.stringify(value, null, 2), "utf8"),
    catch: (cause) => new FileSystemError({ message: `Failed to write ${file}`, cause }),
  });
}
