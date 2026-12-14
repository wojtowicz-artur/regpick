import { Schema as S } from "effect";
import { cssSelector } from "../cssVariables.js";
import { shadcnTransform } from "../namespaces.js";

// The workflows use these types without loading the schema at runtime.
// npm run schema:generate derives the wire contract from the same shapes.
const text = S.String;
const nullable = S.NullOr(text);
const count = S.Int.check(S.isGreaterThanOrEqualTo(0));
const component = { name: text, source: nullable };
const componentId = S.Struct(component).annotate({ identifier: "ComponentId" });
const findings = S.Literals(["ok", "issues_found"]);
const requirement = S.Struct({
  component: text,
  source: S.optionalKey(text),
  version: S.optionalKey(text),
});
const dependency = {
  package: text,
  declared: S.optionalKey(text),
  requirements: S.mutable(S.Array(requirement)),
  reason: S.Literals(["incompatible", "ambiguous", "unverified"]),
};
export const dependencyIssue = S.Struct(dependency).annotate({ identifier: "DependencyIssue" });
const conflict = S.Struct({ code: S.Literal("dependency_conflict"), ...dependency }).annotate({
  identifier: "DependencyConflict",
});
export type DependencyIssue = typeof dependencyIssue.Type;

export const list = S.Struct({
  command: S.Literal("list"),
  status: S.Literal("ok"),
  source: text,
  components: S.Array(S.Struct({ name: text, type: text, version: nullable })),
});
export type ListResult = typeof list.Type;

const projectIssue = S.Union([
  S.Struct({ code: S.Literal("pending_operation"), path: text }),
  S.Struct({ code: S.Literal("missing_source"), component: componentId }),
  S.Struct({ code: S.Literal("dependency_cycle"), source: text, cycle: S.Array(text) }),
  S.Struct({
    code: S.Literal("missing_registry_dependency"),
    component: componentId,
    dependency: text,
  }),
  S.Struct({
    code: S.Literals([
      "missing_file",
      "unknown_hash",
      "missing_portable_base",
      "invalid_portable_base",
    ]),
    component: componentId,
    path: text,
  }),
  S.Struct({
    code: S.Literal("json_property_drift"),
    path: text,
    pointer: text,
    owners: S.Array(text),
  }),
  S.Struct({
    code: S.Literal("css_variable_drift"),
    path: text,
    selector: text,
    name: text,
    owners: S.Array(text),
  }),
  S.Struct({ code: S.Literal("missing_package"), spec: text }),
  conflict,
]).annotate({ identifier: "ProjectIssue" });
const revisionState = S.Literals(["matches", "missing", "different", "unavailable"]);
export type RevisionState = typeof revisionState.Type;
const baseFile = S.Struct({
  path: text,
  status: S.Literals(["verified", "missing", "unreadable", "unknown_hash"]),
  head: S.optionalKey(revisionState),
});
const baseReport = S.Struct({
  storage: S.Literals(["private", "portable"]),
  total: count,
  verified: count,
  unreadable: count,
  files: S.optionalKey(S.Array(baseFile)),
}).annotate({ identifier: "BaseReport" });
export type BaseReport = typeof baseReport.Type;
const inspectedFile = S.Struct({
  path: text,
  status: S.Literals(["clean", "modified", "missing", "unknown", "skipped"]),
});
export const inspection = S.Struct({
  command: S.Literals(["status", "doctor"]),
  mergeBases: S.optionalKey(
    S.Struct({
      total: count,
      verified: count,
      portable: count,
      committed: count,
      skipped: count,
      commit: nullable,
      lockfile: revisionState,
      ready: S.Boolean,
    }),
  ),
  status: findings,
  components: S.mutable(
    S.Array(
      S.Struct({
        ...component,
        version: nullable,
        files: S.mutable(S.Array(inspectedFile)),
        mergeBases: S.optionalKey(baseReport),
      }),
    ),
  ),
  issues: S.mutable(S.Array(projectIssue)),
  warnings: S.mutable(S.Array(dependencyIssue)),
});
export type InspectionResult = typeof inspection.Type;

const jsxSuggestion = S.Struct({
  kind: S.Literal("jsx_attributes"),
  decision: S.Literal("review_only"),
  localAttribute: text,
  upstreamAttribute: text,
  openingTag: text,
  warning: text,
}).annotate({ identifier: "JsxSuggestion" });
export type JsxSuggestion = typeof jsxSuggestion.Type;

const previewFile = S.Struct({
  suggestion: S.optionalKey(jsxSuggestion),
  path: text,
  action: S.Literals(["create", "replace", "merge", "preserve", "sync", "conflict", "untrack"]),
  mergeIssue: S.optionalKey(
    S.Literals(["untracked", "deleted", "missing_base", "unsupported", "too_large", "overlap"]),
  ),
  diff: S.optionalKey(nullable),
}).annotate({ identifier: "PreviewFile" });
export type PreviewFile = typeof previewFile.Type;
const plannedComponent = S.Struct({
  name: text,
  source: text,
  currentVersion: nullable,
  portableBases: S.optionalKey(S.Boolean),
  availableVersion: nullable,
  registryDependencies: S.optionalKey(
    S.Struct({ current: S.NullOr(S.Array(text)), planned: S.Array(text) }),
  ),
  files: S.Struct({
    created: count,
    modified: count,
    conflicts: count,
    details: S.Array(previewFile),
  }),
}).annotate({ identifier: "PlannedComponent" });
const sharedChange = {
  path: text,
  action: S.Literals([
    "create",
    "replace",
    "delete",
    "share",
    "release",
    "keep_existing",
    "keep_modified",
    "preserve",
  ]),
  owners: S.Array(text),
  diff: S.optionalKey(text),
};
export type MemberAction = typeof sharedChange.action.Type;
const cssVariable = S.Struct({
  ...sharedChange,
  selector: cssSelector,
  name: text,
}).annotate({ identifier: "CssVariableChange" });
const jsonProperty = S.Struct({
  ...sharedChange,
  pointer: text,
}).annotate({ identifier: "JsonPropertyChange" });
export type JsonPropertyChange = typeof jsonProperty.Type;
export type CssVariableChange = typeof cssVariable.Type;
const documentChanges = {
  cssVariables: S.optionalKey(S.Array(cssVariable)),
  jsonProperties: S.optionalKey(S.Array(jsonProperty)),
};

const diagnostic = S.Struct({
  code: count,
  file: S.optionalKey(text),
  line: S.optionalKey(count),
  column: S.optionalKey(count),
});
const typecheck = S.Union([
  S.Struct({ status: S.Literal("no_changes") }),
  S.Struct({ status: S.Literal("incomplete"), reason: text }),
  S.Struct({
    status: S.Literals(["passed", "failed"]),
    checkedFiles: count,
    diagnosticCount: count,
    diagnostics: S.Array(diagnostic),
  }),
]).annotate({ identifier: "TypecheckResult" });
export type TypecheckResult = typeof typecheck.Type;

const preview = {
  typecheck: S.optionalKey(typecheck),
  ...documentChanges,
  components: S.mutable(S.Array(plannedComponent)),
  skipped: S.Array(text),
  packages: S.Struct({ dependencies: S.Array(text), devDependencies: S.Array(text) }),
  warnings: S.Array(dependencyIssue),
  reason: S.optionalKey(S.Literals(["no_components", "no_updates", "no_selection"])),
};
export const add = S.Struct({
  command: S.Literal("add"),
  status: S.Literal("preview"),
  ...preview,
});
export const updateScope = S.Struct({ components: count, registries: count });
export type UpdateScope = typeof updateScope.Type;
const sha256 = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const externalDependency = S.Union([
  S.Struct({
    name: text,
    id: sha256,
    status: S.Literal("resolved"),
    version: nullable,
    revision: sha256,
  }),
  S.Struct({ name: text, id: sha256, status: S.Literal("retained") }),
]).annotate({ identifier: "ExternalDependency" });
export type ExternalDependency = typeof externalDependency.Type;

const pluginIdentity = { name: S.NonEmptyString, version: S.NonEmptyString };
const pluginUse = S.Union([
  S.Struct({ ...pluginIdentity, type: S.Literal("source"), apiVersion: S.Literal(1) }),
  S.Struct({
    ...pluginIdentity,
    type: S.Literal("file-transform"),
    apiVersion: S.Literal(1),
    path: text,
    changed: S.Boolean,
  }),
  S.Struct({
    ...pluginIdentity,
    type: S.Literal("resource"),
    apiVersion: S.Literal(2),
    target: S.Union([
      S.Struct({ kind: S.Literal("json-property"), path: text, pointer: text }),
      S.Struct({ kind: S.Literal("css-variable"), path: text, selector: cssSelector, name: text }),
    ]),
  }),
]).annotate({ identifier: "PluginUse" });
export type PluginUse = typeof pluginUse.Type;
const origin = S.Struct({
  component: text,
  source: text,
  adapter: text,
  version: nullable,
  changed: S.Boolean,
  plugins: S.Array(pluginUse),
}).annotate({ identifier: "ComponentOrigin" });

export const update = S.Struct({
  provenance: S.optionalKey(S.Array(origin)),
  command: S.Literal("update"),
  scope: S.optionalKey(updateScope),
  status: S.Literals(["up_to_date", "updates_available"]),
  candidateId: S.optionalKey(sha256),
  externalDependencies: S.optionalKey(S.Array(externalDependency)),
  planId: S.optionalKey(sha256),
  ...preview,
});
export type PreviewResult = typeof add.Type | typeof update.Type;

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
export const validation = S.Struct({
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
export const tracking = S.Struct({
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
export const removal = S.Struct({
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

export const cache = S.Struct({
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

export const validationDetails = S.Union([
  S.Struct({ conflicts: S.Array(dependencyIssue) }),
  S.Struct({ unverifiedComponents: S.Array(componentId) }),
  S.Struct({
    dependents: S.Array(S.Struct({ name: text, source: nullable, dependency: text })),
  }),
]);
export type ValidationDetails = typeof validationDetails.Type;
