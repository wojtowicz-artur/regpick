import { Schema as S } from "effect";
import { LockfileSchema, stateRecord } from "../lockfile/schema.js";
import type { CssVariable, OwnedJsonProperty } from "@/domain/models/state.js";

const transactionSteps = [
  "write_journal",
  "commit_files",
  "commit_lockfile",
  "reconcile_deps",
] as const;
export type TransactionStep = (typeof transactionSteps)[number];

const sha256 = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const backup = stateRecord({
  path: S.NonEmptyString,
  before: sha256,
  // A deletion has no post-commit file. Keep the permissions for restoration.
  after: S.NullOr(sha256),
  mode: S.optional(S.Int.check(S.makeFilter((value) => value >= 0 && value <= 0o777))),
});

export const JournalSchema = stateRecord({
  backups: S.Array(backup),
  id: S.NonEmptyString,
  command: S.Literals(["add", "update", "remove"]),
  status: S.Literal("pending"),
  currentStep: S.Literal("transaction"),
  lastCompletedStep: S.Literals(transactionSteps),
  plannedFiles: S.Array(S.NonEmptyString),
  plannedHashes: S.Record(S.String, sha256),
  lockfileBackup: S.optional(LockfileSchema),
  lockfileWasAbsent: S.Boolean,
  lockfileBeforeHash: S.optional(sha256),
  lockfileAfterHash: sha256,
  lockfilePath: S.NonEmptyString,
  hasExternalFiles: S.Boolean,
  installDependencies: S.Boolean,
}).check(
  S.makeFilter(
    ({ plannedFiles, plannedHashes }) =>
      plannedFiles.length === Object.keys(plannedHashes).length &&
      new Set(plannedFiles).size === plannedFiles.length &&
      plannedFiles.every((file) => Object.hasOwn(plannedHashes, file)),
    { message: "Expected exactly one hash for each planned file" },
  ),
  S.makeFilter(
    (entry) =>
      entry.lockfileWasAbsent
        ? entry.command === "add" &&
          entry.lockfileBackup === undefined &&
          entry.lockfileBeforeHash === undefined
        : !!entry.lockfileBackup && !!entry.lockfileBeforeHash,
    { message: "Invalid lockfile backup metadata" },
  ),
  S.makeFilter(
    (entry) => entry.lastCompletedStep !== "reconcile_deps" || entry.installDependencies,
    { message: "Unexpected dependency installation step" },
  ),
  S.makeFilter(
    (entry) =>
      entry.command === "remove"
        ? entry.plannedFiles.length === 0 &&
          !entry.installDependencies &&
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
          )
        : !entry.backups.some((file) => file.after === null),
    { message: "Invalid removal journal" },
  ),
);

export type JournalEntry = typeof JournalSchema.Type;
