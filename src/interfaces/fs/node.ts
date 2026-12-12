import { FileSystemError, JsonError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";
import { isProjectFile } from "@/domain/pathPolicy.js";
import path from "node:path";
import { Effect, Layer } from "effect";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import { inspectPath, isMissing, statIfPresent, writeAtomic } from "./files.js";
import { FileSystemPort } from "./port.js";

async function removeProjectFile(cwd: string, file: string, expectedHash?: string) {
  const target = path.resolve(cwd, file);
  const relative = path.relative(cwd, target);
  if (!isProjectFile(cwd, target) || relative === LOCKFILE_NAME || relative === JOURNAL_NAME) {
    throw new Error(`Refusing to remove a protected path: ${file}`);
  }
  try {
    const stat = await fsPromises.lstat(target);
    if (!stat.isFile()) throw new Error(`Expected a regular file: ${file}`);
    const root = await fsPromises.realpath(cwd);
    const resolved = await fsPromises.realpath(target);
    if (
      !isProjectFile(root, resolved) ||
      [LOCKFILE_NAME, JOURNAL_NAME].includes(path.relative(root, resolved))
    ) {
      throw new Error(`Refusing to remove a protected path: ${file}`);
    }
    if (expectedHash && computeHash(await fsPromises.readFile(target, "utf8")) !== expectedHash) {
      throw new Error(`File has changed since installation: ${file}`);
    }
    await fsPromises.unlink(target);
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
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
    removeProjectFile: (cwd, file, expectedHash) =>
      Effect.tryPromise({
        try: () => removeProjectFile(cwd, file, expectedHash),
        catch: (cause) => new FileSystemError({ message: `Failed to remove ${file}`, cause }),
      }),
    ensureDir: (path) =>
      Effect.tryPromise({
        try: () => fsPromises.mkdir(path, { recursive: true }),
        catch: (cause) =>
          new FileSystemError({
            message: `Failed to ensure directory: ${path}`,
            cause,
          }),
      }),
    writeFile: (path, content, encoding) =>
      Effect.tryPromise({
        try: () => writeAtomic(path, content, encoding),
        catch: (cause) =>
          new FileSystemError({
            message: `Failed to write file: ${path}`,
            cause,
          }),
      }),
    readFile: (path, encoding) =>
      Effect.tryPromise({
        try: () => fsPromises.readFile(path, encoding),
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
      Effect.tryPromise({
        try: () => {
          const content = JSON.stringify(value, null, opts?.spaces ?? 2);
          return opts?.exclusive
            ? fsPromises.writeFile(path, content, { encoding: "utf8", flag: "wx" })
            : writeAtomic(path, content, "utf8");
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
