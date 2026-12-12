import { ConfigTag } from "@/interfaces/config/port.js";
import { type AppError } from "@/core/errors.js";
import { resolveListSourceDecision } from "@/domain/listCore.js";
import { type ListIntent } from "@/domain/models/intent.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { RegistryPort } from "@/registry/port.js";
import { Effect } from "effect";

export const listWorkflow = (
  intent: ListIntent,
): Effect.Effect<void, AppError, RegistryPort | PromptPort | ConfigTag> =>
  Effect.gen(function* () {
    const registry = yield* RegistryPort;
    const prompt = yield* PromptPort;
    const config = yield* ConfigTag;

    const sources = config.registry.sources;

    const { source, requiresPrompt } = resolveListSourceDecision(intent.source, sources);

    let finalSource = source;

    if (requiresPrompt || !finalSource) {
      finalSource = yield* prompt.text({
        message: "Enter registry URL to list components from:",
      });
    }

    if (!finalSource) {
      return;
    }

    yield* prompt.info(`Translating registry from ${finalSource}...`);
    const manifest = yield* registry.loadManifest(finalSource);

    yield* prompt.success(`Registry loaded (${manifest.items.length} items)`);
    for (const item of manifest.items) {
      yield* prompt.info(`- ${item.name} [${item.type}]`);
    }
  });
