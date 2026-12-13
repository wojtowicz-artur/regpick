import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import { resolveListSourceDecision } from "@/domain/listCore.js";
import type { ListIntent } from "@/domain/models/intent.js";
import type { ListResult } from "@/domain/models/results.js";
import { ConfigTag } from "@/interfaces/config/port.js";
import type { UserCancelled } from "@/core/errors.js";
import { RegistryPort } from "@/registry/port.js";

export const listWorkflow = (
  intent: ListIntent,
  chooseSource?: () => Effect.Effect<string, UserCancelled>,
) =>
  Effect.gen(function* () {
    const registry = yield* RegistryPort;
    const config = yield* ConfigTag;
    let { source } = resolveListSourceDecision(intent.source, config.registry.sources);
    if (!source && chooseSource) source = yield* chooseSource();
    if (!source)
      return yield* new ValidationError({
        message: "Specify a registry for list or configure a registry source.",
      });
    const manifest = yield* registry.loadManifest(source, { indexOnly: true });
    return {
      command: "list",
      status: "ok",
      source: manifest.source,
      components: manifest.items.map(({ name, type, version }) => ({
        name,
        type,
        version: version ?? null,
      })),
    } satisfies ListResult;
  });
