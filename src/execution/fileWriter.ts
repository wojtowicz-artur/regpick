import { Context, Effect } from "effect";
import path from "node:path";
import { FileSystemError } from "@/core/errors.js";
import type { FileSystemPort } from "@/execution/fs/port.js";

export type Write = { id: string; content: string };
export type CheckedWrite = Write & { expectedHash: string | null };

export class FileWriter extends Context.Service<
  FileWriter,
  { write(files: readonly CheckedWrite[], journalId: string): Effect.Effect<void, FileSystemError> }
>()("FileWriter") {}

export const createFileWriter = (fs: typeof FileSystemPort.Service) =>
  FileWriter.of({
    write(files, journalId) {
      return Effect.forEach(
        files,
        (file) =>
          Effect.gen(function* () {
            // A parent directory may have been replaced since the journal
            // was opened. Never create directories through a changed link.
            if ((yield* fs.inspectPath(file.id)).resolved !== file.id)
              return yield* new FileSystemError({
                message: `Target changed while writing: ${file.id}`,
              });
            yield* fs.ensureDir(path.dirname(file.id));
            yield* fs.writeFile(file.id, file.content, {
              expectedHash: file.expectedHash,
              journalId,
            });
          }),
        { discard: true },
      );
    },
  });
