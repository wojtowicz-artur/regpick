import type { FileSystemError, JsonError } from "@/core/errors.js";
import { Context, Effect } from "effect";

export type RemovalGuard = { expectedPath: string } | { journalId: string };

export class FileSystemPort extends Context.Service<
  FileSystemPort,
  {
    existsSync(path: string): boolean;
    pathExists(path: string): Effect.Effect<boolean, FileSystemError>;
    inspectPath(path: string): Effect.Effect<
      {
        resolved: string;
        exists: boolean;
        regular: boolean;
        mode: number;
      },
      FileSystemError
    >;
    ensureDir(path: string): Effect.Effect<void, FileSystemError>;
    removeProjectFile(
      cwd: string,
      file: string,
      expectedHash: string,
      guard: RemovalGuard,
    ): Effect.Effect<void, FileSystemError>;
    writeFile(
      path: string,
      content: string | Uint8Array,
      options: { expectedHash: string | null; journalId?: string },
    ): Effect.Effect<void, FileSystemError>;
    readFile(path: string): Effect.Effect<string | Uint8Array, FileSystemError>;
    readJsonSync<T = unknown>(path: string): Effect.Effect<T, JsonError>;
    stat(
      path: string,
    ): Effect.Effect<{ isDirectory(): boolean; isFile(): boolean }, FileSystemError>;
    readdir(path: string): Effect.Effect<string[], FileSystemError>;
  }
>()("FileSystemPort") {}
