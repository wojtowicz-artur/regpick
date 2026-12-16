import { Effect } from "effect";
import { RegistryError } from "@/core/errors.js";

export const invalid = (message: string) => new RegistryError({ message });

// Pure format checks also run in the standalone publication validator.
export const checked = <A>(validate: () => A) =>
  Effect.try({
    try: validate,
    catch: (cause) => invalid(cause instanceof Error ? cause.message : "Cannot load registry."),
  });
