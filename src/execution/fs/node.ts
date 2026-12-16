import { projectMutation } from "@/execution/mutation.js";
import { FileSystemError, JsonError } from "@/core/errors.js";
import { removeProjectFile } from "./removal.js";
import { Effect, Layer } from "effect";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import { inspectPath, statIfPresent, writeAtomic } from "./files.js";
import { FileSystemPort } from "./port.js";

function writeContent(file: string, content: string | Uint8Array, exclusive = false) {
  return exclusive
    ? fsPromises.writeFile(file, content, { flag: "wx" })
    : writeAtomic(file, content);
}

export const createNodeFileSystemLive = () =>
  Layer.succeed(FileSystemPort, {
    existsSync: (path) => fs.existsSync(path),
    pathExists: (file) =>
      Effect.tryPromise({
        try: async () => Boolean(await statIfPresent(file)),
        catch: (cause) => new FileSystemError({ message: `Failed to check ${file}`, cause }),
      }),
    inspectPath: (file) =>
      Effect.tryPromise({
        try: () => inspectPath(file),
        catch: (cause) => new FileSystemError({ message: `Failed to resolve ${file}`, cause }),
      }),
    removeProjectFile: (cwd, file, expectedHash, guard) =>
      projectMutation({
        try: () => removeProjectFile(cwd, file, expectedHash, guard),
        catch: (cause) =>
          new FileSystemError({
            message: `Failed to remove ${file}${cause instanceof Error ? ". " + cause.message : ""}`,
            cause,
          }),
      }),
    ensureDir: (path) =>
      projectMutation({
        try: () => fsPromises.mkdir(path, { recursive: true }),
        catch: (cause) =>
          new FileSystemError({
            message: `Failed to ensure directory: ${path}`,
            cause,
          }),
      }),
    writeFile: (path, content, options) =>
      projectMutation({
        try: () =>
          options?.expectedHash === undefined
            ? writeContent(path, content, options?.exclusive)
            : writeAtomic(path, content, options),
        catch: (cause) =>
          new FileSystemError({
            message: `Failed to write file: ${path}`,
            cause,
          }),
      }),
    readFile: (path) =>
      Effect.tryPromise({
        try: (signal) => fsPromises.readFile(path, { signal }),
        catch: (cause) =>
          new FileSystemError({
            message: `Failed to read file: ${path}`,
            cause,
          }),
      }),
    readJsonSync: <T = unknown>(path: string) =>
      Effect.try({
        try: () => {
          const content = fs.readFileSync(path, "utf8");
          return JSON.parse(content) as T;
        },
        catch: (cause) => new JsonError({ message: `Failed to read JSON: ${path}`, cause }),
      }),
    writeJson: (path, value, opts) =>
      projectMutation({
        try: () => {
          const content = JSON.stringify(value, null, opts?.spaces ?? 2);
          return writeContent(path, content, opts?.exclusive);
        },
        catch: (cause) => new JsonError({ message: `Failed to write JSON: ${path}`, cause }),
      }),
    stat: (path) =>
      Effect.tryPromise({
        try: () => fsPromises.stat(path),
        catch: (cause) =>
          new FileSystemError({
            message: `Failed to stat path: ${path}`,
            cause,
          }),
      }),
    readdir: (path) =>
      Effect.tryPromise({
        try: () => fsPromises.readdir(path),
        catch: (cause) =>
          new FileSystemError({
            message: `Failed to read directory: ${path}`,
            cause,
          }),
      }),
  });
