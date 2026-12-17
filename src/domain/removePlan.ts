import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import type { RemoveIntent } from "./models/intent.js";
import type { ValidationDetails } from "./models/resultFields.js";
import type { ProjectState } from "./models/state.js";
import { registryId } from "./registrySource.js";
import { selectInstalled } from "./updatePlan.js";

export const selectRemoval = (
  previous: ProjectState,
  flags: RemoveIntent["flags"],
  sources: Record<string, string>,
) =>
  Effect.gen(function* () {
    // An empty update filter means everything. Removal always needs explicit names.
    if (!flags.components.length)
      return yield* new ValidationError({ message: "Specify components to remove." });
    const selected = yield* selectInstalled(previous, flags, sources);
    const removed = new Map<string, string>();
    for (const [key, record] of selected) {
      const name = record.name ?? key;
      if (record.source) removed.set(name, registryId(record.source, flags.cwd));
    }
    const removedSources = new Set(removed.values());
    const next: ProjectState = {
      ...previous,
      components: { ...previous.components },
    };
    for (const [key] of selected) delete next.components[key];

    const dependents = [];
    const unverified = [];
    for (const [key, record] of Object.entries(next.components)) {
      // A partial upgrade can leave unknown edges even in a v5 document.
      const source = record.source ? registryId(record.source, flags.cwd) : undefined;
      if (record.registryDependencies === undefined) {
        if (!source || removedSources.has(source))
          unverified.push({ name: record.name ?? key, source: record.source ?? null });
        continue;
      }
      for (const name of new Set(record.registryDependencies)) {
        const dependencySource = removed.get(name);
        if (!dependencySource || (source && source !== dependencySource)) continue;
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
    return { selected, next };
  });
