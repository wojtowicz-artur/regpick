import { Effect } from "effect";
import { FileSystemError, UserCancelled, ValidationError } from "@/core/errors.js";
import type { CacheIntent } from "@/domain/models/intent.js";
import type { CacheResult } from "@/domain/models/results.js";
import type { ProjectCache } from "@/execution/cache.js";
import { PromptPort } from "@/interfaces/prompt/port.js";

export const useCache = <A>(operation: () => Promise<A>) =>
  Effect.tryPromise({
    try: operation,
    catch: (cause) => new FileSystemError({ message: "Cannot access the Regpick cache.", cause }),
  });

export const manageCache = ({ operation, flags }: CacheIntent, cache: ProjectCache) =>
  Effect.gen(function* () {
    const entries = yield* useCache(cache.list);
    if (operation === "list")
      return { command: "cache", operation, status: "ok", entries } satisfies CacheResult;
    const prompt = yield* PromptPort;
    if (entries.length && !flags.yes) {
      if (!prompt.interactive)
        return yield* new ValidationError({
          message: "Review cache list, then run cache clean --yes in a non-interactive terminal.",
        });
      if (
        !(yield* prompt.confirm({
          message: `Delete ${entries.length} cached entries for this project?`,
          initialValue: false,
        }))
      )
        return yield* new UserCancelled({ message: "Cache cleanup cancelled." });
    }
    const count = yield* useCache(() => cache.clean(entries.map((entry) => entry.name)));
    yield* prompt.success(`Removed cached entries: ${count}`);
  });
