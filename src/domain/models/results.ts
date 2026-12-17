import { Schema as S } from "effect";
import { shadcnTransform } from "../namespaces.js";
import { component, count, conflict, findings, nullable, sha256, text } from "./resultFields.js";
import { baseReport, inspection } from "./inspection.js";
import { add, documentChanges, update } from "./preview.js";

const list = S.Struct({
  command: S.Literal("list"),
  status: S.Literal("ok"),
  source: text,
  components: S.Array(S.Struct({ name: text, type: text, version: nullable })),
});
export type ListResult = typeof list.Type;

const buildIssue = S.Struct({
  code: S.Literals([
    "invalid_build",
    "unsupported_item",
    "missing_import",
    "ambiguous_import",
    "invalid_module",
    "build_conflict",
  ]),
  component: text,
  message: text,
  file: S.optionalKey(text),
  specifier: S.optionalKey(text),
  dependency: S.optionalKey(text),
  affected: S.Array(text),
}).annotate({ identifier: "BuildIssue" });
export type BuildIssue = typeof buildIssue.Type;

const registryIssue = S.Union([
  buildIssue,
  S.Struct({ code: S.Literal("schema_violation"), path: text, message: text }),
  S.Struct({ code: S.Literal("missing_registry_dependency"), component: text, dependency: text }),
  S.Struct({ code: S.Literals(["dependency_cycle", "invalid_target"]), message: text }),
  S.Struct({ code: S.Literal("invalid_name"), index: count }),
  S.Struct({ code: S.Literal("invalid_package"), component: text, spec: text }),
  S.Struct({ code: S.Literal("unreadable_file"), component: text, file: text, message: text }),
  conflict,
]).annotate({ identifier: "RegistryIssue" });
export type RegistryIssue = typeof registryIssue.Type;
const validation = S.Struct({
  command: S.Literal("validate"),
  format: S.optionalKey(S.Literal("shadcn")),
  schema: S.optionalKey(S.Literals(["registry", "registry-item"])),
  build: S.optionalKey(
    S.Struct({
      registry: text,
      total: count,
      checked: count,
      blocked: S.Array(text),
      externalDependencies: S.Array(text),
      externalImports: S.Array(S.Struct({ component: text, file: text, specifier: text })),
      candidateId: S.optionalKey(sha256),
    }),
  ),
  status: findings,
  source: text,
  componentCount: count,
  fileCount: count,
  issues: S.Array(registryIssue),
});
export type ValidationResult = typeof validation.Type;

const evidence = S.Struct({
  path: text,
  evidence: S.Literals([
    "git",
    "working_tree",
    "already_tracked",
    "missing",
    "not_in_commit",
    "mismatch",
  ]),
  local: S.Literals(["unchanged", "modified", "missing"]),
  shadcnTransform: S.optionalKey(shadcnTransform),
  needsInstallationCommit: S.optionalKey(S.Boolean),
  diff: S.optionalKey(nullable),
});
export type TrackingFile = typeof evidence.Type;
const tracking = S.Struct({
  ...documentChanges,
  command: S.Literal("track"),
  status: S.Literals(["ready", "unverified", "already_tracked"]),
  commit: nullable,
  bases: S.Literals(["private", "portable"]),
  components: S.mutable(
    S.Array(
      S.Struct({
        name: text,
        source: text,
        action: S.Literals(["track", "already_tracked", "blocked"]),
        blockReason: S.optionalKey(S.Literals(["no_files", "unverified_files", "paths_changed"])),
        existingBases: S.optionalKey(baseReport),
        files: S.Array(evidence),
        dependencies: S.Array(text),
        devDependencies: S.Array(text),
        registryDependencies: S.Array(text),
      }),
    ),
  ),
});
export type TrackingResult = typeof tracking.Type;

const removalFile = S.Struct({
  path: text,
  action: S.Literals([
    "delete",
    "missing",
    "keep_modified",
    "keep_unknown",
    "keep_skipped",
    "keep_external",
    "keep_unsafe",
  ]),
});
export type RemovalFile = typeof removalFile.Type;
const removal = S.Struct({
  ...documentChanges,
  command: S.Literal("remove"),
  status: S.Literal("preview"),
  components: S.mutable(
    S.Array(
      S.Struct({
        ...component,
        version: nullable,
        files: S.Array(removalFile),
      }),
    ),
  ),
});
export type RemovalResult = typeof removal.Type;

const cache = S.Struct({
  command: S.Literal("cache"),
  operation: S.Literal("list"),
  status: S.Literal("ok"),
  entries: S.Array(S.Struct({ name: text, bytes: count, modifiedAt: text })),
});
export type CacheResult = typeof cache.Type;

const owners = S.Array(text);
const documentReasons = ["differing_requirements", "local_value", "modified", "missing"] as const;
const resourceConflict = S.Union([
  S.Struct({
    kind: S.Literal("file"),
    id: text,
    component: text,
    path: text,
    reason: S.Literals([
      "local",
      "untracked",
      "deleted",
      "missing_base",
      "unsupported",
      "too_large",
      "overlap",
    ]),
  }),
  S.Struct({
    kind: S.Literal("css-variable"),
    path: text,
    owners,
    selector: text,
    name: text,
    reason: S.Literals([...documentReasons, "important"]),
    position: S.optionalKey(S.Struct({ line: count, column: count })),
  }),
  S.Struct({
    kind: S.Literal("json-property"),
    path: text,
    owners,
    pointer: text,
    reason: S.Literals(documentReasons),
  }),
  S.Struct({
    kind: S.Literal("package"),
    name: text,
    owners,
    reason: S.Literals(["incompatible", "ambiguous"]),
  }),
]).annotate({ identifier: "ResourceConflict" });
const conflictReport = S.Struct({
  command: S.Literal("conflicts"),
  operation: S.Literals(["add", "update"]),
  status: S.Literal("reviewed"),
  total: count,
  counts: S.Struct({ file: count, "css-variable": count, "json-property": count, package: count }),
  conflicts: S.Array(resourceConflict),
  unverifiedPackages: S.Array(text),
});
export const commandResults = [
  conflictReport,
  list,
  inspection,
  add,
  update,
  tracking,
  validation,
  removal,
  cache,
] as const;
export type CommandResult = (typeof commandResults)[number]["Type"];
