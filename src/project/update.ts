import { registryFilter } from "./registryFilter.js";
import { Effect } from "effect";
import { ConfigTag } from "@/interfaces/config/port.js";
import { RegistryError, ValidationError } from "@/core/errors.js";
import { buildInstallPlan, resolveInstallItems } from "@/domain/addPlan.js";
import { type ComponentChange, indexComponents } from "@/domain/changeSet.js";
import type { RegpickLockfile } from "@/domain/models/index.js";
import { componentsSource, namespacePattern, installedNameFilter } from "@/domain/namespaces.js";
import { selectUpdateRoots } from "@/domain/updatePlan.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { RegistryPort } from "@/registry/port.js";
import { type CandidateReview, noChanges, prepareChanges } from "@/workflows/changes.js";
import { mergeUpdates } from "@/workflows/merge.js";
import { finishInstallation, type InstallationInput as UpdateInput } from "./installation.js";
import { readCandidate } from "./candidate.js";
import { beginReview } from "@/engine/review.js";
import { previewInstallation } from "@/workflows/preview.js";

const detectUpdates = (lockfile: RegpickLockfile, flags: UpdateInput) =>
  Effect.gen(function* () {
    const registry = yield* RegistryPort;
    const config = yield* ConfigTag;
    const candidates: ComponentChange[] = [];
    const selectedRoots: ComponentChange[] = [];
    const bySource = indexComponents(lockfile, flags.cwd);
    const groups = yield* selectUpdateRoots(
      lockfile,
      registryFilter(flags, lockfile, config.registry.sources),
      config.registry.sources,
    );
    if (
      flags.candidate &&
      (!flags.registry ||
        groups.size !== 1 ||
        (groups.has(componentsSource) && !namespacePattern.test(flags.registry)))
    )
      return yield* new ValidationError({
        message:
          "A candidate requires a preview scoped to one installed registry. Specify --registry.",
      });
    const candidate =
      flags.candidate && flags.registry
        ? yield* readCandidate(flags.cwd, flags.candidate, flags.registry)
        : undefined;
    let review: CandidateReview | undefined;
    const filter = installedNameFilter(flags.exclude ?? [], flags.registry);
    for (const [source, keys] of groups) {
      const installed = bySource(source);
      const excluded = (name: string) => filter(source, name);
      const retained = new Set([...installed.keys()].filter(excluded));
      const manifest = yield* registry.loadManifest(source, {
        names: keys.map((key) => lockfile.components[key].name ?? key),
        retained,
        previous: (name) => installed.get(name)?.record,
        candidate,
      });
      if (candidate) {
        review = {
          candidateId: candidate.id,
          externalDependencies: manifest.externalDependencies ?? [],
        };
      }
      const items = new Map(manifest.items.map((item) => [item.name, item]));
      const roots = [];
      for (const key of keys) {
        const name = lockfile.components[key].name ?? key;
        const item = items.get(name);
        if (!item)
          return yield* new RegistryError({
            message: `Cannot update ${name}: missing from ${source}.`,
          });
        roots.push(item);
      }
      // Excluded dependencies can only be satisfied by an existing installation
      // from the same registry. Never silently reinstall an excluded name.
      const resolvedItems = yield* resolveInstallItems(roots, manifest, retained);
      const blocked = resolvedItems.find((item) => excluded(item.name));
      if (blocked)
        return yield* new ValidationError({
          message: `Excluded component ${blocked.name} is required but not installed from ${source}.`,
        });
      const plan = yield* buildInstallPlan(resolvedItems, flags.cwd, config);
      const prepared = yield* prepareChanges("update", flags, installed, source, plan);
      const changes = flags.merge
        ? yield* mergeUpdates(flags.cwd, prepared, !!flags.diff)
        : prepared;
      candidates.push(...changes);
      const names = new Set(roots.map((root) => root.name));
      selectedRoots.push(...changes.filter((change) => names.has(change.item.name)));
    }
    return { candidates, selectedRoots, candidate: review };
  });

export const loadUpdate = (flags: UpdateInput) =>
  Effect.gen(function* () {
    const lockfile = yield* LockfilePort;
    const { value: previous } = yield* lockfile.read(flags.cwd);
    const filtered = flags.components?.length || flags.registry || flags.exclude?.length;
    if ((!filtered || flags.candidate) && !Object.keys(previous.components).length) {
      return noChanges("no_components");
    }

    const { candidates, selectedRoots, candidate } = yield* detectUpdates(previous, flags);
    const updates = candidates.filter((change) => change.changed);
    if (!updates.length) {
      if (!selectedRoots.length) return noChanges("no_selection");
      return noChanges("no_updates", [], candidates, candidate);
    }

    return {
      kind: "update" as const,
      previous,
      candidates,
      selectedRoots,
      candidate,
      updates,
      filtered,
    };
  });

export const previewUpdate = (
  input: UpdateInput & { explain?: boolean; typecheck?: boolean | string },
) =>
  Effect.gen(function* () {
    const session = yield* loadUpdate(input);
    const pending =
      "reason" in session
        ? session
        : yield* finishInstallation(
            input,
            session,
            beginReview(session.candidates, session.selectedRoots).changes(),
          );
    return yield* previewInstallation("update", input, pending);
  });
