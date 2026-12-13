import { Effect } from "effect";
import type { RegpickLockfile } from "@/domain/models/state.js";
import { indexResources } from "@/domain/resources.js";
import { reconcileMembers } from "@/engine/members.js";
import { ValidationError } from "@/core/errors.js";
import { planDocuments } from "./documents.js";
import { checkOwnership } from "./targets.js";

// All consumer operations check the same index before reading declarations.
// Keep the original proposal for dependency selection, and the reconciled
// snapshot for the writer. Inspection passes the same state on both sides.
export const prepareResources = (
  cwd: string,
  previous: RegpickLockfile,
  proposed: RegpickLockfile,
  access: "inspect" | "remove" | { jsonTargets?: readonly string[] },
) =>
  Effect.gen(function* () {
    const resources = indexResources(previous, proposed);
    // Inspection and explicit removal rely solely on previously recorded
    // claims. Attaching or updating a registry requires consumer consent.
    if (typeof access === "object") {
      const allowed = new Set(access.jsonTargets);
      for (const property of resources.properties.values()) {
        if (property.affected && !allowed.has(property.path))
          return yield* new ValidationError({
            message: `Review ${property.path} before adding it to install.jsonTargets in the project configuration.`,
          });
      }
    }
    yield* checkOwnership(cwd, resources);
    const { ownership, documents } = yield* planDocuments(cwd, resources);
    return { resources, documents, next: reconcileMembers(proposed, ownership) };
  });
