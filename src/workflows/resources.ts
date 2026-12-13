import { Effect } from "effect";
import type { RegpickLockfile } from "@/domain/models/state.js";
import { indexResources } from "@/domain/resources.js";
import { reconcileCss } from "@/engine/css.js";
import { planStylesheets } from "./stylesheets.js";
import { checkOwnership } from "./targets.js";

// All consumer operations check the same index before reading declarations.
// Keep the original proposal for dependency selection, and the reconciled
// snapshot for the writer. Inspection passes the same state on both sides.
export const prepareResources = (
  cwd: string,
  previous: RegpickLockfile,
  proposed: RegpickLockfile,
) =>
  Effect.gen(function* () {
    const resources = indexResources(previous, proposed);
    yield* checkOwnership(cwd, resources);
    const { ownership, sheets } = yield* planStylesheets(cwd, resources.variables);
    return { resources, sheets, next: reconcileCss(proposed, ownership) };
  });
