import { Schema as S } from "effect";
import { cssSelector } from "../cssVariables.js";
import { count, dependencyIssue, nullable, sha256, text } from "./resultFields.js";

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
export const documentChanges = {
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
export const origin = S.Struct({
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
