import path from "node:path";
import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import { decodeUtf8, parseJsonText } from "@/core/text.js";
import type { ValidateIntent } from "@/domain/models/intent.js";
import { FileSystemPort } from "@/execution/fs/port.js";

// Deliberately skip registry adapters, plugins and executable project config.
export const validateRegistryFormat = (intent: ValidateIntent) =>
  Effect.gen(function* () {
    const {
      source,
      flags: { cwd, registry },
    } = intent;
    if (!source.endsWith(".json")) {
      const { inspectBuild } = yield* Effect.promise(() => import("./shadcnBuild.js"));
      return (yield* inspectBuild(intent)).result;
    }
    if (registry || intent.flags.components)
      return yield* new ValidationError({
        message: "Use a build directory for --registry or --select.",
      });
    if (/^[a-z][\w+.-]*:\/\//i.test(source) || /^[/\\]{2}/.test(source))
      return yield* new ValidationError({
        message: "Expected a local JSON file for --format shadcn.",
      });
    const fs = yield* FileSystemPort;
    const target = yield* fs.inspectPath(path.resolve(cwd, source));
    if (!target.exists || !target.regular)
      return yield* new ValidationError({
        message: "Expected a regular local JSON file for --format shadcn.",
      });
    const bytes = yield* fs.readFile(target.resolved);
    const value = yield* Effect.try({
      try: () => parseJsonText(decodeUtf8(bytes)),
      catch: () => new ValidationError({ message: "Expected a valid UTF-8 JSON document." }),
    });
    return yield* Effect.tryPromise({
      try: async () =>
        (await import("@/integrations/shadcn/format.js")).checkShadcnFormat(source, value),
      catch: () =>
        new ValidationError({ message: "Could not check the document against the shadcn schema." }),
    });
  });
