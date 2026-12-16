import { Effect } from "effect";
import { UserCancelled, ValidationError } from "@/core/errors.js";
import type { CacheIntent } from "@/domain/models/intent.js";
import type { CacheResult } from "@/domain/models/results.js";
import type { ProjectCache } from "@/execution/cache.js";
import { useCache, writeCache } from "@/execution/cacheEffect.js";
import { PromptPort } from "@/interfaces/prompt/port.js";

export const manageCache = ({ operation, flags }: CacheIntent, cache: ProjectCache) =>
  Effect.gen(function* () {
    const all = yield* useCache(cache.list);
    const entries = flags.httpOnly ? all.filter((entry) => entry.name.startsWith("http-")) : all;
    if (operation === "list")
      return { command: "cache", operation, status: "ok", entries } satisfies CacheResult;
    const prompt = yield* PromptPort;
    if (entries.length && !flags.yes) {
      if (!prompt.interactive)
        return yield* new ValidationError({
          message: `Review cache list, then run cache clean${flags.httpOnly ? " --http-only" : ""} --yes in a non-interactive terminal.`,
        });
      const bases = entries.filter((entry) => entry.name.startsWith("base-")).length;
      if (bases)
        yield* prompt.warn(
          `This removes ${bases} private merge originals. Use cache clean --http-only to keep them.`,
        );
      if (
        !(yield* prompt.confirm({
          message: `Delete ${entries.length} cached entries for this project?`,
          initialValue: false,
        }))
      )
        return yield* new UserCancelled({ message: "Cache cleanup cancelled." });
    }
    const count = yield* writeCache(() => cache.clean(entries.map((entry) => entry.name)));
    yield* prompt.success(`Removed cached entries: ${count}`);
  });
