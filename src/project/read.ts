import { Effect } from "effect";
import type {
  CommandIntent,
  TrackIntent,
  RemoveIntent,
  ValidateIntent,
} from "@/domain/models/intent.js";
import { installationHistory } from "@/execution/history.js";
import { readConfig } from "@/interfaces/config/loader.js";
import { registryLayer } from "@/registryLayer.js";
import { inspectProject } from "@/workflows/inspect.js";
import { validateRegistry } from "@/workflows/validate.js";
import { validateRegistryFormat } from "@/workflows/validateFormat.js";
import { planRemoval } from "./remove.js";
import { planTracking } from "./track.js";

// Keep service setup specific to each operation. In particular removing a
// component by name needs neither a registry nor executable configuration.
export const removalForProject = (intent: RemoveIntent) =>
  Effect.gen(function* () {
    const sources = intent.flags.registry
      ? (yield* readConfig(intent.flags.cwd)).config.registry.sources
      : {};
    return yield* planRemoval(intent, sources);
  });

export const trackingForProject = (intent: TrackIntent, signal?: AbortSignal) =>
  Effect.gen(function* () {
    const history = yield* installationHistory(intent.flags.cwd, intent.flags.from, signal);
    return yield* planTracking(intent, history).pipe(
      Effect.provide(registryLayer(intent.flags, signal, history)),
    );
  });

export function inspectForProject(
  intent: Extract<CommandIntent, { command: "status" | "doctor" }>,
  signal?: AbortSignal,
) {
  const { cwd } = intent.flags;
  const access = readConfig(cwd).pipe(
    Effect.map(({ config }) => config.install.allowOutsideProject),
  );
  return inspectProject(cwd, intent.command, access, intent.flags.bases, signal);
}

export const validateForProject = (intent: ValidateIntent, signal?: AbortSignal) =>
  intent.flags.format === "shadcn"
    ? validateRegistryFormat(intent)
    : validateRegistry(intent).pipe(Effect.provide(registryLayer(intent.flags, signal)));
