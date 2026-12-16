import { Effect } from "effect";

// Interrupting a fiber cannot cancel an in-flight rename or unlink. Forward
// cancellation where supported (e.g. a package manager), then keep the project
// lock until this one mutation settles. The next step remains interruptible.
export function projectMutation<A, E>(operation: {
  try: (signal: AbortSignal) => Promise<A>;
  catch: (cause: unknown) => E;
}) {
  return Effect.callback<A, E>((resume, signal) => {
    const run = async () => {
      try {
        const value = await operation.try(signal);
        resume(Effect.succeed(value));
      } catch (cause) {
        resume(Effect.failSync(() => operation.catch(cause)));
      }
    };
    const pending = run();
    return Effect.promise(() => pending);
  });
}
