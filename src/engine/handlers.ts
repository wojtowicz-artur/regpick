import type { ValidationError } from "@/core/errors.js";
import type { Resource } from "@/domain/resources.js";
import { decidePackage, type PackageContext, type PackageDecision } from "@/domain/dependencies.js";
import { decideProperty, type LocalProperty, type PropertyDecision } from "./jsonProperties.js";
import { decideCss, type CssDecision, type LocalDeclaration } from "./css.js";
import { decideFile, type FileEvidence, type FileDecision } from "./files.js";

type Planning = {
  file: { evidence: FileEvidence; decision: FileDecision };
  "json-property": { evidence: LocalProperty | undefined; decision: PropertyDecision };
  "css-variable": { evidence: LocalDeclaration | undefined; decision: CssDecision };
  package: { evidence: PackageContext; decision: PackageDecision };
};

// Each handler sees one indexed resource and only the evidence needed to plan it.
// No filesystem, editor, writer, or package manager is passed into the engine.
export type ResourceHandler<R extends Resource> = (
  resource: R,
  evidence: Planning[R["kind"]]["evidence"],
) => Planning[R["kind"]]["decision"] | ValidationError;

// A new resource kind needs an explicit contract and implementation. Dispatch
// stays statically typed, so a call cannot mix a resource and another kind's input.
export const resourceHandlers = {
  file: decideFile,
  "json-property": decideProperty,
  "css-variable": decideCss,
  package: decidePackage,
} as const satisfies { [R in Resource as R["kind"]]: ResourceHandler<R> };
