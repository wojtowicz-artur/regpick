import { Effect } from "effect";
import type {
  CommandIntent,
  TrackIntent,
  RemoveIntent,
  RegistryFlags,
  UpdateIntent,
} from "@/domain/models/intent.js";
import { installationHistory } from "@/execution/history.js";
import { readConfig } from "@/configuration/loader.js";
import { registryLayer } from "@/registryLayer.js";
import { inspectProject } from "@/workflows/inspect.js";
import { validateRegistry } from "@/workflows/validate.js";
import { validateRegistryFormat } from "@/workflows/validateFormat.js";
import { planRemoval } from "./remove.js";
import { planTracking } from "./track.js";

import type { AppError, UserCancelled } from "@/core/errors.js";
import type { ProjectServices } from "@/execution/projectLayer.js";
import type { CommandResult } from "@/domain/models/results.js";
import { previewAdd } from "./add.js";
import { previewUpdate } from "./update.js";
import { collectConflicts } from "./conflicts.js";
import { installationInput } from "./replay.js";
import { decode, install } from "./contract.js";
import { listRegistry } from "./list.js";
import type { ChooseItems } from "./selection.js";

// Keep service setup specific to each operation. In particular removing a
// component by name needs neither a registry nor executable configuration.
export const removalForProject = Effect.fnUntraced(function* (intent: RemoveIntent) {
  const sources = intent.flags.registry
    ? (yield* readConfig(intent.flags.cwd)).config.registry.sources
    : {};
  return yield* planRemoval(intent, sources);
});

export const trackingForProject = Effect.fnUntraced(function* (
  intent: TrackIntent,
  signal?: AbortSignal,
) {
  const history = yield* installationHistory(intent.flags.cwd, intent.flags.from, signal);
  return yield* planTracking(intent, history).pipe(
    Effect.provide(registryLayer(intent.flags, signal, history)),
  );
});

function inspectForProject(
  intent: Extract<CommandIntent, { command: "status" | "doctor" }>,
  signal?: AbortSignal,
) {
  const { cwd } = intent.flags;
  const access = readConfig(cwd).pipe(
    Effect.map(({ config }) => config.install.allowOutsideProject),
  );
  return inspectProject(cwd, intent.command, access, intent.flags.bases, signal);
}

export const conflictsForProject = (flags: RegistryFlags, input: unknown, signal?: AbortSignal) => {
  const request = decode(install, input);
  const options = installationInput({ cwd: flags.cwd, offline: !!flags.offline }, request);
  return collectConflicts(request, options).pipe(Effect.provide(registryLayer(flags, signal)));
};

export const updateForProject = (flags: UpdateIntent["flags"], signal?: AbortSignal) =>
  previewUpdate(flags).pipe(Effect.provide(registryLayer(flags, signal)));

export type ReadIntent = Extract<
  CommandIntent,
  { command: "list" | "validate" | "status" | "doctor" | "remove" | "track" | "add" | "update" }
>;

type ReadOptions = {
  chooseSource?: () => Effect.Effect<string, UserCancelled>;
  chooseItems?: ChooseItems;
  reportBases?: (extra: { total: number; inHead?: number } | undefined) => Effect.Effect<void>;
};

// Installation intents here always return previews, without a write session.
export function readProject(
  intent: ReadIntent,
  signal?: AbortSignal,
  { chooseSource, chooseItems, reportBases }: ReadOptions = {},
): Effect.Effect<CommandResult, AppError, ProjectServices> {
  switch (intent.command) {
    case "status":
    case "doctor":
      return inspectForProject(intent, signal).pipe(
        Effect.tap(({ inventory }) =>
          reportBases ? Effect.flatMap(inventory, reportBases) : Effect.void,
        ),
        Effect.map(({ result }) => result),
      );
    case "validate":
      return intent.flags.format === "shadcn"
        ? validateRegistryFormat(intent)
        : validateRegistry(intent).pipe(Effect.provide(registryLayer(intent.flags, signal)));
    case "list":
      return listRegistry(intent, chooseSource).pipe(
        Effect.provide(registryLayer(intent.flags, signal)),
      );
    case "remove":
      return removalForProject(intent).pipe(Effect.map(({ inspection }) => inspection.result));
    case "track":
      return trackingForProject(intent, signal).pipe(Effect.map(({ result }) => result));
    case "add":
      return previewAdd(intent, chooseItems).pipe(
        Effect.provide(registryLayer(intent.flags, signal)),
      );
    case "update":
      return updateForProject(intent.flags, signal);
  }
}
