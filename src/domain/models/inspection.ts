import { Schema as S } from "effect";
import {
  component,
  componentId,
  conflict,
  count,
  dependencyIssue,
  findings,
  nullable,
  text,
} from "./resultFields.js";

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
export const baseReport = S.Struct({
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
