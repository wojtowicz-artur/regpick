import { Cause, Effect, Exit, Result, Schema as S } from "effect";
import { commandProgram } from "./bootstrap.js";
import { toAppError, UserCancelled, ValidationError } from "./core/errors.js";
import type { CommandIntent } from "./domain/models/intent.js";
import { validateUpdateSelection } from "./domain/selection.js";
import { createNodeFileSystemLive } from "./execution/fs/node.js";
import { nonInteractive } from "./interfaces/prompt/nonInteractive.js";
import { PromptPort } from "./interfaces/prompt/port.js";
import { commandResult, failureResult } from "./interfaces/result.js";
import type { RegpickResponse } from "./sdk/client.js";

type Project = { cwd: string; offline: boolean; signal?: AbortSignal };
type Query =
  | Extract<CommandIntent, { command: "list" | "validate" | "status" | "doctor" }>
  | (Extract<CommandIntent, { command: "add" | "update" | "track" | "remove" }> & {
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
  portable: S.optional(S.Boolean),
  diff: S.optional(S.Boolean),
  overwrite: S.optional(S.Boolean),
};
const add = S.Struct({ registry: name, components: names, ...preview });
const tracking = S.Struct({
  registry: name,
  components: names,
  from: S.optional(name),
  portable: S.optional(S.Boolean),
  diff: S.optional(S.Boolean),
});
const removal = S.Struct({ registry: S.optional(name), components: names });
const update = S.Struct({
  candidate: S.optional(name),
  registry: S.optional(name),
  components: S.optional(names),
  exclude: S.optional(S.Array(name)),
  merge: S.optional(S.Boolean),
  ...preview,
});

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
    case "doctor":
      return { command, flags: { cwd, json: true } };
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
      const { registry, components, diff, overwrite, portable } = parse(add, input);
      return {
        command,
        source: registry,
        flags: { ...flags, components: [...components], diff, overwrite, portable, dryRun: true },
      };
    }
    case "track": {
      const { registry, components, from, diff, portable } = parse(tracking, input);
      return {
        command,
        source: registry,
        flags: { ...flags, components: [...components], from, diff, portable, dryRun: true },
      };
    }
    case "update": {
      const options = parse(update, input);
      if (options.candidate && !options.registry)
        throw new ValidationError({ message: "Select a registry for the candidate." });
      const components = [...new Set(options.components)];
      const exclude = [...new Set(options.exclude)];
      validateUpdateSelection(components, exclude, options);
      return { command, flags: { ...flags, ...options, components, exclude, dryRun: true } };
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

export async function runQuery<C extends ReadCommand>(
  project: Project,
  command: C,
  input: unknown,
): Promise<RegpickResponse<C>> {
  const { signal } = project;
  const cancelled = () => new UserCancelled({ message: "Query cancelled." });
  try {
    if (signal?.aborted) throw cancelled();
    const intent = query(project, command, input);
    const exit = await Effect.runPromiseExit(
      commandProgram(intent, signal).pipe(
        Effect.provideService(PromptPort, nonInteractive),
        Effect.provide(createNodeFileSystemLive()),
      ),
      { signal },
    );
    if (Exit.isFailure(exit)) throw signal?.aborted ? cancelled() : Cause.squash(exit.cause);
    if (!exit.value || exit.value.command !== command)
      throw new Error("Unexpected result from Regpick.");
    // The dispatcher handles multiple commands. The check above narrows
    // this particular response to the command requested by the caller.
    return commandResult(exit.value) as RegpickResponse<C>;
  } catch (error) {
    return failureResult(toAppError(error));
  }
}
