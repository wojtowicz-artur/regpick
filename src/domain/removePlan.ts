import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import type { RemoveIntent } from "./models/intent.js";
import type { ValidationDetails } from "./models/results.js";
import type { RegpickLockfile } from "./models/state.js";
import { withResourceVersion } from "./changeSet.js";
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
    const removedSources = new Set(
      selected.map(([, { source }]) => (source ? registryId(source, flags.cwd) : null)),
    );
    const next: RegpickLockfile = {
      ...previous,
      components: { ...previous.components },
    };
    for (const [key] of selected) delete next.components[key];

    const dependents = [];
    const unverified = [];
    for (const [key, record] of Object.entries(next.components)) {
      // Older installers recorded package dependencies but no component
      // relationships. A partial upgrade can leave these records in v3 too.
      if (record.registryDependencies === undefined) {
        if (
          !record.source ||
          removedSources.has(null) ||
          removedSources.has(registryId(record.source, flags.cwd))
        )
          unverified.push({ name: record.name ?? key, source: record.source ?? null });
        continue;
      }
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
    if (unverified.length) {
      const names = unverified.map(({ name }) => name).join(", ");
      return yield* new ValidationError({
        message: `Cannot verify removal. The lockfile has no registry dependency information for ${names}. Check their registry sources, review regpick update --diff and update these components before retrying.`,
        details: { unverifiedComponents: unverified } satisfies ValidationDetails,
      });
    }
    return { selected, next: withResourceVersion(next) };
  });
