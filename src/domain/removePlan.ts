import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import type { RemoveIntent } from "./models/intent.js";
import type { ValidationDetails } from "./models/results.js";
import type { RegpickLockfile } from "./models/state.js";
import { registryId } from "./registrySource.js";
import { selectInstalled } from "./updatePlan.js";

export const selectRemoval = (
  previous: RegpickLockfile,
  flags: RemoveIntent["flags"],
  sources: Record<string, string>,
) =>
  Effect.gen(function* () {
    // An empty update filter means everything. Removal always needs explicit names.
    if (!flags.components.length)
      return yield* new ValidationError({ message: "Specify components to remove." });
    const selected = yield* selectInstalled(previous, flags, sources);
    const removed = new Map(selected.map(([key, record]) => [record.name ?? key, record]));
    const next: RegpickLockfile = {
      ...previous,
      lockfileVersion: 3,
      components: { ...previous.components },
    };
    for (const [key] of selected) delete next.components[key];

    const dependents = [];
    for (const [key, record] of Object.entries(next.components)) {
      for (const name of new Set(record.registryDependencies)) {
        const dependency = removed.get(name);
        if (!dependency) continue;
        // An older record with no source cannot prove it uses another copy.
        if (
          record.source &&
          dependency.source &&
          registryId(record.source, flags.cwd) !== registryId(dependency.source, flags.cwd)
        )
          continue;
        dependents.push({
          name: record.name ?? key,
          source: record.source ?? null,
          dependency: name,
        });
      }
    }
    if (dependents.length) {
      const pairs = dependents.map(({ name, dependency }) => `${name} requires ${dependency}`);
      return yield* new ValidationError({
        message: `Cannot remove components still in use: ${pairs.join(", ")}. Include the dependents in the same removal or keep their dependencies.`,
        details: { dependents } satisfies ValidationDetails,
      });
    }
    return { selected, next };
  });
