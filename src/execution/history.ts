import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { Effect } from "effect";
import { FileSystemError, ValidationError } from "@/core/errors.js";
import { BASE_DIRECTORY, LOCKFILE_NAME } from "@/domain/models/state.js";
import { computeHash } from "@/core/hash.js";
import { decodeUtf8, parseJsonText } from "@/core/text.js";
import type { ProjectFiles } from "./fs/project.js";

const run = promisify(execFile);

function gitReader(cwd: string, signal?: AbortSignal) {
  return async (...args: string[]) => {
    const { stdout } = await run(
      "git",
      [
        "--no-pager",
        "--no-optional-locks",
        "--no-replace-objects",
        "-c",
        "core.fsmonitor=false",
        ...args,
      ],
      {
        cwd,
        signal,
        encoding: "buffer",
        maxBuffer: 32 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1" },
      },
    );
    return stdout;
  };
}

// Only suggest commits. A chosen revision still has to pass full track verification.
export async function installationCandidates(cwd: string, files: string[], signal?: AbortSignal) {
  if (!files.length) return [];
  const git = gitReader(cwd, signal);
  const paths = [...new Set(files)].slice(0, 32);
  const rows = new Map<string, string>();
  for (const filter of [["--diff-filter=A"], []]) {
    const log = await git(
      "--literal-pathspecs",
      "log",
      "--no-show-signature",
      "--no-renames",
      "-6",
      "--format=%H%x09%cs%x09%s",
      ...filter,
      "HEAD",
      "--",
      ...paths,
    );
    for (const line of log.toString().split("\n")) {
      const [id, date, ...subject] = line.split("\t");
      if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(id))
        rows.set(id, id.slice(0, 12) + " " + date + " " + subject.join(" ").slice(0, 90));
    }
  }
  return [...rows].map(([value, label]) => ({ value, label }));
}

// Resolve the revision once. All subsequent requests use immutable object IDs.
// No checkout, filters, shell interpolation, submodules or historical plugins.
async function openTree(cwd: string, revision: string, signal?: AbortSignal, paths = ["."]) {
  const git = gitReader(cwd, signal);
  if (!revision.trim() || revision.startsWith("-") || /[\0\n\r]/.test(revision)) throw new Error();
  const commit = (await git("rev-parse", "--verify", "--end-of-options", revision + "^{commit}"))
    .toString()
    .trim();
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) throw new Error();
  // ls-tree uses the caller's directory as the scope and prints relative
  // paths, including when a workspace is nested in a larger repository.
  const entries = new Map<string, string>();
  for (const row of decodeUtf8(await git("ls-tree", "-r", "-z", commit, "--", ...paths)).split(
    "\0",
  )) {
    if (!row) continue;
    const tab = row.indexOf("\t");
    const [mode, kind, oid] = row.slice(0, tab).split(" ");
    if (kind === "blob" && (mode === "100644" || mode === "100755"))
      entries.set(row.slice(tab + 1), oid);
  }
  const key = (file: string) =>
    path.relative(cwd, path.resolve(cwd, file)).split(path.sep).join("/");
  const has = (file: string) => entries.has(key(file));
  async function read(file: string) {
    const object = entries.get(key(file));
    if (!object) throw new Error("Missing file in the installation commit.");
    return git("cat-file", "blob", object);
  }
  function overlay(live: ProjectFiles): ProjectFiles {
    const originalFile = (file: string) =>
      Effect.tryPromise({
        try: () => read(file),
        catch: (cause) =>
          new FileSystemError({
            message: cause instanceof Error ? cause.message : "Cannot read historical file.",
            cause,
          }),
      });
    return {
      readConfig: originalFile,
      existsSync: (file) => has(file) || live.existsSync(file),
      readFile: Effect.fnUntraced(function* (file: string) {
        if (!has(file)) return yield* live.readFile(file);
        const bytes = yield* originalFile(file);
        if (key(file) !== "components.json") return bytes;
        // Historical settings can affect layout, but only today's project can select hosts.
        const currentBytes = yield* live.readFile(file);
        return yield* Effect.try({
          try: () => {
            const original = parseJsonText(decodeUtf8(bytes));
            const current = parseJsonText(decodeUtf8(currentBytes));
            if (
              !original ||
              typeof original !== "object" ||
              !current ||
              typeof current !== "object"
            )
              throw new Error("Invalid components.json.");
            return JSON.stringify({
              ...original,
              registries: "registries" in current ? current.registries : undefined,
            });
          },
          catch: () => new FileSystemError({ message: "Invalid components.json." }),
        });
      }),
    };
  }
  return {
    commit,
    overlay,
    has,
    read,
    hash: (file: string) =>
      Effect.tryPromise({
        try: async () => (has(file) ? computeHash(await read(file)) : null),
        catch: () =>
          new ValidationError({ message: "Cannot read the original Git blob for " + file + "." }),
      }),
  };
}

export type InstallationHistory = Awaited<ReturnType<typeof openTree>>;

// Inspect only the two paths a teammate needs for the base report. A missing
// repository or unavailable history must never imply that the files match.
export const baseHistory = (cwd: string, signal?: AbortSignal) =>
  Effect.tryPromise(() => openTree(cwd, "HEAD", signal, [LOCKFILE_NAME, BASE_DIRECTORY])).pipe(
    Effect.orElseSucceed(() => undefined),
  );

export const installationHistory = (cwd: string, revision?: string, signal?: AbortSignal) =>
  revision === undefined
    ? Effect.succeed(undefined)
    : Effect.tryPromise({
        try: () => openTree(cwd, revision, signal),
        catch: () =>
          new ValidationError({
            message:
              "Cannot read the installation commit. Check --from, the local Git history and the project directory.",
          }),
      });
