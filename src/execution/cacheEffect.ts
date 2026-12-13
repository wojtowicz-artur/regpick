import { Effect } from "effect";
import { FileSystemError } from "@/core/errors.js";

export const useCache = <A>(operation: () => Promise<A>) =>
  Effect.tryPromise({
    try: operation,
    catch: (cause) => new FileSystemError({ message: "Cannot access the Regpick cache.", cause }),
  });
