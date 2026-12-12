import { Context, Effect } from "effect";
import path from "node:path";
import type { FileSystemError } from "@/core/errors.js";
import type { FileSystemPort } from "@/interfaces/fs/port.js";

export type Write = { id: string; content: string };

export class FileWriter extends Context.Tag("FileWriter")<
  FileWriter,
  { write(files: readonly Write[]): Effect.Effect<void, FileSystemError> }
>() {}

export const createFileWriter = (fs: Context.Tag.Service<FileSystemPort>) =>
  FileWriter.of({
    write(files) {
      return Effect.forEach(
        files,
        (file) =>
          Effect.gen(function* () {
            yield* fs.ensureDir(path.dirname(file.id));
            yield* fs.writeFile(file.id, file.content, "utf-8");
          }),
        { discard: true },
      );
    },
  });
