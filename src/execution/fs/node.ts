import { FileSystemError, JsonError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import { isStatePath } from "@/domain/models/state.js";
import { isGitMetadata, isProjectFile } from "@/domain/pathPolicy.js";
import path from "node:path";
import { Effect, Layer } from "effect";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import { discardLinkedTemp, inspectPath, isMissing, statIfPresent, writeAtomic } from "./files.js";
import { FileSystemPort, type RemovalGuard } from "./port.js";

async function removeProjectFile(
  cwd: string,
  file: string,
  expectedHash: string | undefined,
  guard: RemovalGuard,
) {
  const target = path.resolve(cwd, file);
  // A journal written from process.cwd() can store physical paths while
  // recovery uses --cwd through a symlink. Only accept that exact root.
  const base =
    "journalId" in guard && !isProjectFile(cwd, target) ? await fsPromises.realpath(cwd) : cwd;
  const relative = path.relative(base, target);
  if (!isProjectFile(base, target) || isStatePath(relative) || isGitMetadata(relative)) {
    throw new Error(`Refusing to remove a protected path: ${file}`);
  }
  try {
    const stat = await fsPromises.lstat(target);
    if (!stat.isFile()) throw new Error(`Expected a regular file: ${file}`);
    const root = await fsPromises.realpath(cwd);
    const resolved = await fsPromises.realpath(target);
    const expectedPath =
      "expectedPath" in guard ? guard.expectedPath : path.resolve(root, relative);
    if (
      expectedPath !== resolved ||
      !isProjectFile(root, resolved) ||
      isGitMetadata(path.relative(root, resolved)) ||
      isStatePath(path.relative(root, resolved))
    ) {
      throw new Error(`Refusing to remove a protected path: ${file}`);
    }
    if (!expectedHash) throw new Error("The journal has no checksum. Move the file to safety");
    if (stat.nlink > 1 && "journalId" in guard) await discardLinkedTemp(target, guard.journalId);
    if (computeHash(await fsPromises.readFile(target)) !== expectedHash) {
      throw new Error(`File has changed since installation: ${file}`);
    }
    await fsPromises.unlink(target);
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
}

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
      Effect.tryPromise({
        try: () => removeProjectFile(cwd, file, expectedHash, guard),
        catch: (cause) =>
          new FileSystemError({
            message: `Failed to remove ${file}${cause instanceof Error ? ". " + cause.message : ""}`,
            cause,
          }),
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
    writeFile: (path, content, options) =>
      Effect.tryPromise({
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
    readFile: (path, encoding) =>
      Effect.tryPromise({
        try: () => fsPromises.readFile(path, encoding ?? null),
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
