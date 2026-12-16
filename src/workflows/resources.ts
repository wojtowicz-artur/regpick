import { Effect } from "effect";
import type { ProjectState } from "@/domain/models/state.js";
import {
  ownershipConflict,
  resourcePaths,
  checkResourceAccess,
  type ResourceAccess,
} from "@/engine/ownership.js";
import { indexResources, type ResourceIndex } from "@/domain/resources.js";
import { reconcileMembers } from "@/engine/members.js";
import { planDocuments, type DocumentAnswers } from "./documents.js";
import { resolveLocations } from "@/execution/fs/targets.js";

// Both snapshots must agree on physical ownership, including symlink aliases.
export const checkOwnership = (cwd: string, resources: ResourceIndex) =>
  Effect.gen(function* () {
    const locations = yield* resolveLocations(cwd, resourcePaths(resources));
    const error = ownershipConflict(resources, locations);
    if (error) return yield* error;
  });

// All consumer operations check the same index before reading declarations.
// Keep the original proposal for dependency selection, and the reconciled
// snapshot for the writer. Inspection passes the same state on both sides.
export const checkedResources = (
  cwd: string,
  previous: ProjectState,
  proposed: ProjectState,
  access: ResourceAccess,
) =>
  Effect.gen(function* () {
    const resources = indexResources(previous, proposed);
    const error = checkResourceAccess(resources, previous, proposed, access);
    if (error) return yield* error;
    yield* checkOwnership(cwd, resources);
    return resources;
  });

export const prepareResources = (
  cwd: string,
  previous: ProjectState,
  proposed: ProjectState,
  access: ResourceAccess,
  answers?: DocumentAnswers,
) =>
  Effect.gen(function* () {
    const resources = yield* checkedResources(cwd, previous, proposed, access);
    const { ownership, documents } = yield* planDocuments(cwd, resources, answers);
    return { resources, documents, next: reconcileMembers(proposed, ownership) };
  });
