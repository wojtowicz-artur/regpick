import path from "node:path";
import { Context, Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import { JOURNAL_NAME } from "@/domain/models/state.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { JournalPort } from "@/execution/journal/port.js";
import { JournalService } from "@/execution/journal/service.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { LockfileService } from "@/execution/lockfile/service.js";
import { withProjectLock } from "@/execution/projectLock.js";
import { recoverPending, type RecoveryReporter } from "./recover.js";

export class WriteSession extends Context.Service<WriteSession, { cwd: string }>()(
  "WriteSession",
) {}

const hasJournal = (cwd: string) =>
  Effect.flatMap(FileSystemPort, (fs) => fs.pathExists(path.join(cwd, JOURNAL_NAME)));
const pendingError = () =>
  new ValidationError({
    message: "Resolve the pending operation before tracking files or applying a reviewed plan.",
  });

export const assertNoPendingOperation = (cwd: string) =>
  Effect.flatMap(hasJournal(cwd), (pending) =>
    pending ? Effect.fail(pendingError()) : Effect.void,
  );

type Policy<B> = { recover: RecoveryReporter } | { pending: Effect.Effect<B, ValidationError> };
export const rejectPending = { pending: Effect.failSync(pendingError) };

// Acquire before loading executable configuration or rebuilding a plan.
// A reviewed operation must never perform implicit recovery first.
export function withWriteSession<A, E, R, B = never>(
  cwd: string,
  policy: Policy<B>,
  operation: Effect.Effect<A, E, R>,
) {
  return withProjectLock(
    cwd,
    Effect.gen(function* () {
      if ("recover" in policy) yield* recoverPending(cwd, policy.recover);
      else if (yield* hasJournal(cwd)) return yield* policy.pending;
      return yield* operation;
    }).pipe(
      Effect.provideService(WriteSession, { cwd }),
      Effect.provideService(JournalPort, JournalService),
      Effect.provideService(LockfilePort, LockfileService),
    ),
  );
}
