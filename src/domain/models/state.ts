import { Schema as S } from "effect";

export const LOCKFILE_NAME = "regpick.lock.json";
export const JOURNAL_NAME = ".regpick-journal.json";

export const PROJECT_LOCK = ".regpick-lock";

export function isStatePath(relative: string) {
  const [first] = relative.split(/[\\/]/);
  return [JOURNAL_NAME, LOCKFILE_NAME, PROJECT_LOCK].includes(first.toLowerCase());
}

const component = S.Struct({
  name: S.optional(S.NonEmptyString),
  skippedPaths: S.optional(S.mutable(S.Array(S.NonEmptyString))),
  devDependencies: S.optional(S.mutable(S.Array(S.String))),
  registryDependencies: S.optional(S.mutable(S.Array(S.String))),
  version: S.optional(S.String),
  installedAt: S.String,
  source: S.optional(S.String),
  dependencies: S.optional(S.mutable(S.Array(S.String))),
  files: S.mutable(
    S.Array(
      S.Struct({
        path: S.NonEmptyString,
        hash: S.optional(S.String),
      }),
    ),
  ),
});

export type ComponentLockItem = typeof component.Type;

export const LockfileSchema = S.Struct({
  // Accept older files only when their component records are compatible.
  lockfileVersion: S.Union(S.Literal(2, 3), S.transformLiteral(1, 2)),
  components: S.mutable(S.Record({ key: S.String, value: component })),
});

export type RegpickLockfile = typeof LockfileSchema.Type;

const workflowStep = S.Literal(
  "collect_intent",
  "load_registry",
  "select_scope",
  "build_plan",
  "resolve_conflicts",
  "hydrate_files",
  "transform_files",
  "write_journal",
  "commit_files",
  "commit_lockfile",
  "reconcile_deps",
  "finalize",
);

export type WorkflowStep = typeof workflowStep.Type;

const sha256 = S.String.pipe(S.pattern(/^[a-f0-9]{64}$/));
const backup = S.Struct({ path: S.NonEmptyString, before: sha256, after: sha256 });
export type FileBackup = typeof backup.Type;

export const JournalSchema = S.Struct({
  backups: S.optional(S.Array(backup)),
  id: S.NonEmptyString,
  command: S.Literal("add", "update"),
  status: S.Literal("pending"),
  currentStep: S.Literal("write_journal"),
  lastCompletedStep: workflowStep,
  plannedFiles: S.Array(S.NonEmptyString),
  plannedHashes: S.optional(S.Record({ key: S.String, value: sha256 })),
  lockfileBackup: S.optional(LockfileSchema),
  lockfilePath: S.NonEmptyString,
  hasExternalFiles: S.optional(S.Boolean),
  installDependencies: S.optional(S.Boolean),
}).pipe(
  S.filter(
    ({ plannedFiles, plannedHashes }) =>
      !plannedHashes || plannedFiles.every((file) => Object.hasOwn(plannedHashes, file)),
    { message: () => "Expected a hash for every planned file" },
  ),
);

export type JournalEntry = typeof JournalSchema.Type;
