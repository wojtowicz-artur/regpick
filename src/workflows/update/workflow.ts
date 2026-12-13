import { Effect } from "effect";
import { ConfigTag } from "@/interfaces/config/port.js";
import { RegistryError, ValidationError, UserCancelled } from "@/core/errors.js";
import { buildInstallPlan, resolveInstallItems } from "@/domain/addPlan.js";
import { type ComponentChange, indexComponents } from "@/domain/changeSet.js";
import type { RegpickLockfile, UpdateIntent } from "@/domain/models/index.js";
import { componentsSource, namespacePattern, installedNameFilter } from "@/domain/namespaces.js";
import { selectUpdateScope } from "@/domain/updateChanges.js";
import { selectUpdateRoots } from "@/domain/updatePlan.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { RegistryPort } from "@/registry/port.js";
import { type CandidateReview, noChanges, planInstallation, prepareChanges } from "../changes.js";
import { mergeUpdates } from "../merge.js";
import { updatePlanId, changedPlan } from "./approval.js";
import { readCandidate } from "./candidate.js";
import { reviewUpdateConflicts } from "./conflicts.js";

const detectUpdates = (lockfile: RegpickLockfile, flags: UpdateIntent["flags"]) =>
  Effect.gen(function* () {
    const registry = yield* RegistryPort;
    const config = yield* ConfigTag;
    const candidates: ComponentChange[] = [];
    const selectedRoots: ComponentChange[] = [];
    const bySource = indexComponents(lockfile, flags.cwd);
    const groups = yield* selectUpdateRoots(lockfile, flags, config.registry.sources);
    if (
      flags.candidate &&
      (!flags.dryRun ||
        !flags.registry ||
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
        importsFor: (name) => installed.get(name)?.record.shadcnImports,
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
        ? yield* mergeUpdates(flags.cwd, prepared, !!flags.diff && !!flags.dryRun)
        : prepared;
      candidates.push(...changes);
      const names = new Set(roots.map((root) => root.name));
      selectedRoots.push(...changes.filter((change) => names.has(change.item.name)));
    }
    return { candidates, selectedRoots, candidate: review };
  });

export const planUpdate = ({ flags }: UpdateIntent) =>
  Effect.gen(function* () {
    const lockfile = yield* LockfilePort;
    const { value: previous } = yield* lockfile.read(flags.cwd);
    const filtered = flags.components?.length || flags.registry || flags.exclude?.length;
    if ((!filtered || flags.candidate) && !Object.keys(previous.components).length) {
      if (flags.expectPlan) return yield* changedPlan();
      return noChanges("no_components");
    }

    const { candidates, selectedRoots, candidate } = yield* detectUpdates(previous, flags);
    const updates = candidates.filter((change) => change.changed);
    if (!updates.length) {
      if (flags.expectPlan) return yield* changedPlan();
      if (!selectedRoots.length) return noChanges("no_selection");
      return noChanges("no_updates", [], candidates, candidate);
    }

    const prompt = yield* PromptPort;
    const review = !flags.dryRun && !flags.all && !flags.yes && !flags.expectPlan;
    let roots = selectedRoots;
    if (!filtered && review) {
      if (!prompt.interactive)
        return yield* new ValidationError({
          message: "Select updates by name or use --all or --yes in a non-interactive terminal.",
        });
      const selected = yield* prompt.multiselect({
        message: "Select components to update, including their required dependencies",
        options: updates.map(({ item, source }, i) => ({
          value: String(i),
          label: `${item.name} (${source})`,
        })),
      });
      roots = updates.filter((_, i) => selected.includes(String(i)));
    }
    let approved = selectUpdateScope(candidates, roots);
    if (review && prompt.interactive && !flags.overwrite)
      approved = yield* reviewUpdateConflicts(candidates, roots, approved);
    if (!approved.some((change) => change.changed)) return noChanges("no_selection", [], approved);
    const pending = yield* planInstallation(flags.cwd, previous, approved);
    if (candidate) return { ...pending, candidate };
    if (!flags.dryRun && !flags.expectPlan) return pending;
    const planId = yield* updatePlanId(flags, pending);
    if (flags.expectPlan) {
      if (planId !== flags.expectPlan) return yield* changedPlan();
      if (
        !flags.yes &&
        !(yield* prompt.confirm({
          message: "Apply reviewed plan " + planId + "?",
          initialValue: false,
        }))
      )
        return yield* new UserCancelled({ message: "Update cancelled." });
    }
    return { ...pending, planId };
  });
