import { Schema as S } from "effect";
import { jsonPropertyFields } from "../jsonProperties.js";
import { cssVariableFields } from "../cssVariables.js";
import { shadcnImports, shadcnTransform } from "../namespaces.js";

export const LOCKFILE_NAME = "regpick.lock.json";
export const JOURNAL_NAME = ".regpick-journal.json";

export const PROJECT_LOCK = ".regpick-lock";
export const BASE_DIRECTORY = ".regpick/bases";

export function isStatePath(relative: string) {
  const [first, second] = relative.split(/[\\/]/);
  if (first.toLowerCase() === ".regpick" && (!second || second.toLowerCase() === "bases"))
    return true;
  return [JOURNAL_NAME, LOCKFILE_NAME, PROJECT_LOCK].includes(first.toLowerCase());
}

// Retain extension fields when older state is read, recovered or rewritten.
function stateRecord<const Fields extends S.Struct.Fields>(fields: Fields) {
  return S.StructWithRest(S.Struct(fields), [S.Record(S.String, S.Unknown)]);
}

const variable = S.Struct({
  path: S.NonEmptyString.check(
    S.makeFilter(
      (path) =>
        path.endsWith(".css") &&
        !/[\\:]/.test(path) &&
        [...path].every((c) => c >= " ") &&
        !path.split("/").some((part) => !part || part === "." || part === ".."),
    ),
  ),
  ...cssVariableFields,
  managed: S.Boolean,
});
export type CssVariable = typeof variable.Type;

const property = S.Struct({ ...jsonPropertyFields, managed: S.Boolean });
export type OwnedJsonProperty = typeof property.Type;

const component = stateRecord({
  jsonProperties: S.optionalKey(S.Array(stateRecord(property.fields))),
  cssVariables: S.optionalKey(S.Array(stateRecord(variable.fields))),
  name: S.optional(S.NonEmptyString),
  portableBases: S.optional(S.Boolean),
  shadcnImports: S.optional(shadcnImports),
  skippedPaths: S.optional(S.mutable(S.Array(S.NonEmptyString))),
  devDependencies: S.optional(S.mutable(S.Array(S.String))),
  registryDependencies: S.optional(S.mutable(S.Array(S.String))),
  version: S.optional(S.String),
  installedAt: S.String,
  source: S.optional(S.String),
  dependencies: S.optional(S.mutable(S.Array(S.String))),
  files: S.mutable(
    S.Array(
      stateRecord({
        path: S.NonEmptyString,
        hash: S.optional(S.String),
        shadcnTransform: S.optional(shadcnTransform),
      }),
    ),
  ),
});

export type ComponentLockItem = typeof component.Type;

export const LockfileSchema = stateRecord({
  // Accept older files only when their component records are compatible.
  lockfileVersion: S.Union([S.Literals([2, 3, 4, 5]), S.Literal(1).transform(2)]),
  components: S.Record(S.String, S.mutableKey(component)),
}).check(
  S.makeFilter(
    (state) =>
      state.lockfileVersion === 5 ||
      !Object.values(state.components).some((record) => record.jsonProperties?.length),
    { message: "JSON property claims require lockfile version 5." },
  ),
  S.makeFilter(
    (state) =>
      state.lockfileVersion >= 4 ||
      !Object.values(state.components).some((record) => record.cssVariables?.length),
    { message: "CSS variable claims require lockfile version 4." },
  ),
);

export type RegpickLockfile = typeof LockfileSchema.Type;

// Planning only depends on ownership records and opaque extension fields.
export type ProjectState = {
  readonly components: RegpickLockfile["components"];
  readonly [key: string]: unknown;
};

const transactionSteps = [
  "write_journal",
  "commit_files",
  "commit_lockfile",
  "reconcile_deps",
] as const;
export type TransactionStep = (typeof transactionSteps)[number];

// Only the recovery reader accepts the pre-transaction workflow markers.
const workflowStep = S.Literals([
  "collect_intent",
  "load_registry",
  "select_scope",
  "build_plan",
  "resolve_conflicts",
  "hydrate_files",
  "transform_files",
  ...transactionSteps,
  "finalize",
]);

export type WorkflowStep = typeof workflowStep.Type;

const sha256 = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const backup = stateRecord({
  path: S.NonEmptyString,
  before: sha256,
  // A deletion has no post-commit file. Keep the permissions for restoration.
  after: S.NullOr(sha256),
  mode: S.optional(S.Int.check(S.makeFilter((value) => value >= 0 && value <= 0o777))),
});
export type FileBackup = typeof backup.Type;

export const JournalSchema = stateRecord({
  backups: S.optional(S.Array(backup)),
  id: S.NonEmptyString,
  command: S.Literals(["add", "update", "remove"]),
  status: S.Literal("pending"),
  currentStep: S.Literals(["transaction", "write_journal"]),
  lastCompletedStep: workflowStep,
  plannedFiles: S.Array(S.NonEmptyString),
  plannedHashes: S.optional(S.Record(S.String, sha256)),
  lockfileBackup: S.optional(LockfileSchema),
  lockfileWasAbsent: S.optional(S.Boolean),
  lockfileBeforeHash: S.optional(sha256),
  lockfileAfterHash: S.optional(sha256),
  lockfilePath: S.NonEmptyString,
  hasExternalFiles: S.optional(S.Boolean),
  installDependencies: S.optional(S.Boolean),
}).check(
  S.makeFilter(
    ({ plannedFiles, plannedHashes }) =>
      !plannedHashes || plannedFiles.every((file) => Object.hasOwn(plannedHashes, file)),
    { message: "Expected a hash for every planned file" },
  ),
  S.makeFilter(
    (entry) =>
      !entry.lockfileBeforeHash ||
      (entry.lockfileWasAbsent === false && !!entry.lockfileBackup && !!entry.lockfileAfterHash),
    { message: "Invalid lockfile backup metadata" },
  ),
  S.makeFilter(
    (entry) =>
      !entry.lockfileWasAbsent ||
      (entry.command === "add" &&
        !!entry.lockfileAfterHash &&
        (entry.currentStep === "transaction"
          ? entry.lockfileBackup === undefined
          : entry.lockfileBackup?.lockfileVersion === 2 &&
            Object.keys(entry.lockfileBackup.components).length === 0)),
    { message: "Invalid first installation journal" },
  ),
  S.makeFilter(
    (entry) =>
      entry.currentStep !== "transaction" ||
      (transactionSteps.some((step) => step === entry.lastCompletedStep) &&
        !!entry.plannedHashes &&
        !!entry.backups &&
        entry.hasExternalFiles !== undefined &&
        entry.installDependencies !== undefined &&
        (entry.lastCompletedStep !== "reconcile_deps" || entry.installDependencies) &&
        (entry.lockfileWasAbsent || !!entry.lockfileBeforeHash)),
    { message: "Incomplete transaction metadata" },
  ),
  S.makeFilter(
    (entry) =>
      entry.command === "remove"
        ? entry.plannedFiles.length === 0 &&
          !!entry.lockfileBackup &&
          !!entry.lockfileAfterHash &&
          !!entry.backups &&
          entry.backups.every((file) =>
            file.after === null
              ? file.mode !== undefined
              : !!entry.lockfileBackup &&
                entry.lockfileBackup.lockfileVersion >= 4 &&
                Object.values(entry.lockfileBackup.components).some((record) => {
                  const matches = (v: CssVariable | OwnedJsonProperty) =>
                    v.managed && v.path === file.path.replaceAll("\\", "/");
                  return record.cssVariables?.some(matches) || record.jsonProperties?.some(matches);
                }),
          ) &&
          ["write_journal", "commit_files", "commit_lockfile"].includes(entry.lastCompletedStep)
        : !entry.backups?.some((file) => file.after === null),
    { message: "Invalid removal journal" },
  ),
);

export type JournalEntry = typeof JournalSchema.Type;
