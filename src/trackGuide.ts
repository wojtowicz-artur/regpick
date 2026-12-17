import { Effect } from "effect";
import { FileSystemPort } from "@/execution/fs/port.js";
import { projectFiles } from "@/execution/fs/project.js";
import { readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { ValidationError } from "@/core/errors.js";
import { itemPattern, namespacePattern } from "@/domain/namespaces.js";
import { installationCandidates } from "@/execution/history.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { LockfileService } from "@/execution/lockfile/service.js";
import { projectSettings } from "@/integrations/shadcn/config.js";
import { showTrackingPlan } from "@/interfaces/cli/output.js";
import { parseCliArgs } from "@/interfaces/cli/parser.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { trackingForProject } from "@/project/read.js";

// Local hints only. Loading a registry is deferred until the user selects names.
export const discoverUI = Effect.fnUntraced(function* (cwd: string) {
  const root = yield* Effect.tryPromise(() => realpath(cwd));
  const fs = projectFiles(root, yield* FileSystemPort);
  const settings = yield* projectSettings({ cwd: root, fs });
  const layout = yield* settings.layout();
  return yield* Effect.tryPromise(async () => {
    const directory = layout.directory("ui");
    const folder = path.resolve(root, directory);
    if ((await realpath(folder)) !== folder) throw new Error("Cannot scan a linked UI directory.");
    const names = new Set<string>();
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.tsx?$/.test(entry.name) || entry.name.endsWith(".d.ts")) continue;
      const name = entry.name.replace(/\.tsx?$/, "");
      if (itemPattern.test(name)) names.add(name);
    }
    return {
      directory,
      names: [...names].sort(),
      scopes: [
        ...new Set([
          "@shadcn",
          ...settings.namespaces.filter((name) => namespacePattern.test(name)),
        ]),
      ],
    };
  });
});

const chooseUI = (cwd: string) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    const { directory, names, scopes } = yield* discoverUI(cwd).pipe(
      Effect.mapError((error) => {
        const cause = error._tag === "UnknownError" ? error.cause : error;
        return new ValidationError({
          message:
            "Cannot discover shadcn files. Check the UI alias or enter a registry manually. " +
            (cause instanceof Error ? cause.message : ""),
        });
      }),
    );
    if (!names.length)
      return yield* new ValidationError({
        message: "No TypeScript components found in " + directory + ". Choose a registry manually.",
      });
    const scope =
      scopes.length === 1
        ? scopes[0]
        : yield* prompt.select({
            message: "Which registry supplied the components?",
            options: scopes.map((value) => ({ value, label: value })),
          });
    const selected = yield* prompt.multiselect({
      message:
        "Select names from " +
        directory +
        " to verify with " +
        scope +
        " (filenames are only suggestions)",
      options: names.map((value) => ({ value, label: value })),
      required: true,
    });
    if (!selected.length)
      return yield* new ValidationError({ message: "Select a component to verify." });
    return ["preview", "track", "--", scope, ...selected];
  });

// All paths, including a hand-entered source, go through the normal track planner.
// Only a fresh plan under the project lock can reach the final confirmation.
export const guideTracking = (args: string[], signal?: AbortSignal) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    const input = args[0] === "track" ? yield* chooseUI(process.cwd()) : args;
    const intent = parseCliArgs(input);
    if (intent?.command !== "track")
      return yield* new ValidationError({ message: "Expected a tracking selection." });
    const { cwd } = intent.flags;
    let from: string | undefined;
    while (true) {
      const preview = { ...intent, flags: { ...intent.flags, from, dryRun: true } };
      const { result } = yield* trackingForProject(preview, signal).pipe(
        Effect.provideService(LockfilePort, LockfileService),
      );
      yield* showTrackingPlan(result);
      if (result.status === "already_tracked") return;
      if (result.status === "ready") {
        const storage = yield* prompt.select({
          message: "Verified. How should Regpick continue?",
          options: [
            { value: "stop", label: "Finish preview without saving" },
            { value: "private", label: "Review private originals and lock records" },
            {
              value: "portable",
              label: "Review shared originals in .regpick/bases and lock records",
            },
          ],
        });
        if (storage !== "private" && storage !== "portable") return;
        return {
          ...intent,
          flags: {
            ...intent.flags,
            dryRun: false,
            portable: storage === "portable",
            from: result.commit ?? undefined,
          },
        };
      }
      const paths = result.components.flatMap((component) =>
        component.existingBases
          ? []
          : component.files
              .filter(
                (file) =>
                  file.local !== "missing" &&
                  (file.evidence === "mismatch" || file.evidence === "not_in_commit"),
              )
              .map((file) => file.path),
      );
      if (!paths.length)
        return yield* new ValidationError({
          message: "Resolve the blocked files before tracking. Nothing was saved.",
        });
      const candidates = yield* Effect.tryPromise(() =>
        installationCandidates(cwd, paths, signal),
      ).pipe(Effect.orElseSucceed(() => []));
      const choice = yield* prompt.select({
        message: "Verify this selection against a possible installation commit",
        options: [
          { value: "stop", label: "Stop without tracking" },
          ...candidates,
          { value: "manual", label: "Enter a Git revision" },
        ],
      });
      if (choice === "stop") return;
      from =
        choice === "manual"
          ? (yield* prompt.text({ message: "Installation commit or revision" })).trim()
          : choice;
      if (!from) return yield* new ValidationError({ message: "A Git revision is required." });
    }
  });
