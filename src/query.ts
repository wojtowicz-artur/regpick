import { Effect, Result, Schema as S } from "effect";
import { LockfilePort } from "./execution/lockfile/port.js";
import { LockfileService } from "./execution/lockfile/service.js";
import {
  trackingForProject,
  removalForProject,
  inspectForProject,
  validateForProject,
} from "./project/read.js";
import { registryLayer } from "./registryLayer.js";
import { listWorkflow } from "./workflows/list/workflow.js";
import { typecheckOption } from "./project/contract.js";
import { loadAdd, finishAdd } from "./project/add.js";
import { previewInstallation } from "./workflows/preview.js";
import { ValidationError, type AppError } from "./core/errors.js";
import type { CommandIntent } from "./domain/models/intent.js";
import type { FileSystemPort } from "./execution/fs/port.js";
import type { CommandResult } from "./domain/models/results.js";
import { runProject } from "./project/runtime.js";
import { commandResult } from "./interfaces/result.js";
import type { RegpickResponse } from "./sdk/client.js";

import type { ProjectContext as Project } from "./projectOptions.js";
type Query =
  | Extract<CommandIntent, { command: "list" | "validate" | "status" | "doctor" }>
  | (Extract<CommandIntent, { command: "add" | "track" | "remove" }> & {
      flags: { dryRun: true };
    });
export type ReadCommand = Query["command"];

const name = S.NonEmptyString.check(S.isTrimmed());
const names = S.NonEmptyArray(name);
const validation = S.Struct({
  registry: name,
  options: S.Struct({
    format: S.optional(S.Literal("shadcn")),
    registry: S.optional(name),
    components: S.optional(names),
  }),
});
const preview = {
  typecheck: S.optional(typecheckOption),
  portable: S.optional(S.Boolean),
  diff: S.optional(S.Boolean),
  overwrite: S.optional(S.Boolean),
};
const add = S.Struct({ registry: name, components: names, ...preview });
const inspection = S.Struct({ bases: S.optional(S.Boolean) });
const tracking = S.Struct({
  ...inspection.fields,
  registry: name,
  components: names,
  from: S.optional(name),
  portable: S.optional(S.Boolean),
  diff: S.optional(S.Boolean),
});
const removal = S.Struct({ registry: S.optional(name), components: names });
function parse<A, I>(schema: S.Codec<A, I>, input: unknown) {
  const result = S.decodeUnknownResult(schema, { onExcessProperty: "error" })(input);
  if (Result.isFailure(result))
    throw new ValidationError({ message: `Invalid query: ${result.failure.message}` });
  return result.success;
}

// Construct a closed set of read-only intents. Caller options can never
// override the project, enable writes or opt into a package installation.
function query({ cwd, offline }: Project, command: ReadCommand, input: unknown): Query {
  const flags = { cwd, json: true, offline };
  switch (command) {
    case "status":
      return { command, flags: { cwd, json: true } };
    case "doctor":
      return { command, flags: { cwd, json: true, ...parse(inspection, input) } };
    case "list":
      return { command, source: input === undefined ? undefined : parse(name, input), flags };
    case "validate": {
      const { registry, options } = parse(validation, input);
      if ((options.registry || options.components) && !options.format)
        throw new ValidationError({
          message: "Specify format shadcn to select a build namespace or components.",
        });
      return { command, source: registry, flags: { ...flags, ...options } };
    }
    case "add": {
      const { registry, components, diff, overwrite, portable, typecheck } = parse(add, input);
      return {
        command,
        source: registry,
        flags: {
          ...flags,
          components: [...components],
          diff,
          overwrite,
          portable,
          typecheck,
          dryRun: true,
        },
      };
    }
    case "track": {
      const { registry, components, from, diff, portable, bases } = parse(tracking, input);
      return {
        command,
        source: registry,
        flags: { ...flags, components: [...components], from, diff, portable, bases, dryRun: true },
      };
    }
    case "remove": {
      const { components, registry } = parse(removal, input);
      return {
        command,
        flags: { cwd, registry, components: [...new Set(components)], json: true, dryRun: true },
      };
    }
  }
}

function readOnly(
  intent: Query,
  signal?: AbortSignal,
): Effect.Effect<CommandResult, AppError, LockfilePort | FileSystemPort> {
  switch (intent.command) {
    case "status":
    case "doctor":
      return inspectForProject(intent, signal).pipe(Effect.map(({ result }) => result));
    case "validate":
      return validateForProject(intent, signal);
    case "list":
      return listWorkflow(intent).pipe(Effect.provide(registryLayer(intent.flags, signal)));
    case "remove":
      return removalForProject(intent).pipe(Effect.map((p) => p.inspection.result));
    case "track":
      return trackingForProject(intent, signal).pipe(Effect.map((p) => p.result));
    case "add":
      return Effect.gen(function* () {
        const session = yield* loadAdd(intent);
        const pending = yield* finishAdd(intent.flags.cwd, session);
        return yield* previewInstallation("add", intent.flags, pending);
      }).pipe(Effect.provide(registryLayer(intent.flags, signal)));
  }
}

export async function runQuery<C extends ReadCommand>(
  project: Project,
  command: C,
  input: unknown,
): Promise<RegpickResponse<C>> {
  return runProject(project, () => {
    const intent = query(project, command, input);
    return readOnly(intent, project.signal).pipe(
      Effect.provideService(LockfilePort, LockfileService),
      Effect.map((result) => {
        if (result.command !== command) throw new Error("Unexpected result from Regpick.");
        return commandResult(result) as RegpickResponse<C>;
      }),
    );
  });
}
