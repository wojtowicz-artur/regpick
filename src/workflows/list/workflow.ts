import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import { resolveListSourceDecision } from "@/domain/listCore.js";
import type { ListIntent } from "@/domain/models/intent.js";
import type { ListResult } from "@/domain/models/results.js";
import { ConfigTag } from "@/interfaces/config/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { RegistryPort } from "@/registry/port.js";

export const listWorkflow = (intent: ListIntent) =>
  Effect.gen(function* () {
    const registry = yield* RegistryPort;
    const config = yield* ConfigTag;
    let { source } = resolveListSourceDecision(intent.source, config.registry.sources);
    if (!source && !intent.flags.json) {
      const prompt = yield* PromptPort;
      if (prompt.interactive)
        source = yield* prompt.text({ message: "Enter registry URL to list components from:" });
    }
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
