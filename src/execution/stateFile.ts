import { Effect, Schema as S } from "effect";
import { randomUUID } from "node:crypto";
import { lstat, readFile, rename, rm, writeFile } from "node:fs/promises";
import { FileSystemError } from "@/core/errors.js";

export function readState<A, I>(file: string, schema: S.Schema<A, I>) {
  const decode = S.decodeUnknownSync(S.parseJson(schema), { onExcessProperty: "preserve" });
  return Effect.tryPromise({
    try: async () => {
      const stat = await lstat(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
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
    try: async () => {
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify(value, null, 2), { flag: "wx", flush: true });
        await rename(temporary, file);
      } finally {
        await rm(temporary, { force: true });
      }
    },
    catch: (cause) => new FileSystemError({ message: `Failed to write ${file}`, cause }),
  });
}
