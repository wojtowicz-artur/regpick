import { Effect } from "effect";
import type { RegpickLockfile } from "@/domain/models/state.js";
import { componentsSource } from "@/domain/namespaces.js";
import { indexResources } from "@/domain/resources.js";
import { reconcileMembers } from "@/engine/members.js";
import { ValidationError } from "@/core/errors.js";
import { planDocuments, type DocumentAnswers } from "./documents.js";
import { checkOwnership } from "./targets.js";

// All consumer operations check the same index before reading declarations.
// Keep the original proposal for dependency selection, and the reconciled
// snapshot for the writer. Inspection passes the same state on both sides.
export const checkedResources = (
  cwd: string,
  previous: RegpickLockfile,
  proposed: RegpickLockfile,
  access:
    | "inspect"
    | "remove"
    | { jsonTargets?: readonly string[]; cssTargets?: readonly string[] },
) =>
  Effect.gen(function* () {
    const resources = indexResources(previous, proposed);
    // Inspection and explicit removal rely solely on previously recorded
    // claims. Attaching or updating a registry requires consumer consent.
    if (typeof access === "object") {
      // shadcn already binds its stylesheet through components.json. Check
      // both sides so a native definition cannot silently move or release it.
      const stylesheets = new Set(access.cssTargets);
      for (const variable of resources.variables.values()) {
        if (!variable.affected || stylesheets.has(variable.path)) continue;
        if (
          variable.previous.some(
            ({ owner }) => previous.components[owner].source !== componentsSource,
          ) ||
          variable.next.some(({ owner }) => proposed.components[owner].source !== componentsSource)
        )
          return yield* new ValidationError({
            message: `Review ${variable.path} before adding it to install.cssTargets in the project configuration.`,
          });
      }
      const allowed = new Set(access.jsonTargets);
      for (const property of resources.properties.values()) {
        if (property.affected && !allowed.has(property.path))
          return yield* new ValidationError({
            message: `Review ${property.path} before adding it to install.jsonTargets in the project configuration.`,
          });
      }
    }
    yield* checkOwnership(cwd, resources);
    return resources;
  });

export const prepareResources = (
  cwd: string,
  previous: RegpickLockfile,
  proposed: RegpickLockfile,
  access: Parameters<typeof checkedResources>[3],
  answers?: DocumentAnswers,
) =>
  Effect.gen(function* () {
    const resources = yield* checkedResources(cwd, previous, proposed, access);
    const { ownership, documents } = yield* planDocuments(cwd, resources, answers);
    return { resources, documents, next: reconcileMembers(proposed, ownership) };
  });
