import { Effect } from "effect";
import { FileSystemError } from "@/core/errors.js";
import { projectMutation } from "./mutation.js";

const cacheError = (cause: unknown) =>
  new FileSystemError({ message: "Cannot access the Regpick cache.", cause });

export const useCache = <A>(operation: () => Promise<A>) =>
  Effect.tryPromise({ try: operation, catch: cacheError });

export const writeCache = <A>(operation: () => Promise<A>) =>
  projectMutation({ try: operation, catch: cacheError });
