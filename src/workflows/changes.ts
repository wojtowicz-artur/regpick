import type { InstallationExecution } from "@/engine/executionPlan.js";
import { Effect } from "effect";
import { ConfigTag } from "@/configuration/port.js";
import { ValidationError } from "@/core/errors.js";
import { isPackageSpec } from "@/domain/dependencies.js";
import { planFileResources, planPackageResources } from "@/engine/resourcePlan.js";
import { unresolvedOwnership, type InstalledComponents } from "@/domain/componentIndex.js";
import type { ResourceIndex } from "@/domain/resources.js";
import { installedGraph } from "@/domain/registryGraph.js";
import type { DependencyIssue, ValidationDetails } from "@/domain/models/resultFields.js";
import type { ExternalDependency, PreviewResult } from "@/domain/models/preview.js";
import {
  buildChangeSet,
  planComponent,
  type ChangeSet,
  type ComponentChange,
  type Snapshot,
} from "@/domain/changeSet.js";
import type {
  AddFlags,
  DependencyPlan,
  InstallPlan,
  PlannedWrite,
  ProjectState,
} from "@/domain/models/index.js";
import { readPortableBase } from "@/execution/portableBases.js";
import type { DocumentPlan, DocumentAnswers } from "./documents.js";
import { prepareResources } from "./resources.js";
import { verifyImports } from "./verifyImports.js";
import { prepareFiles } from "./files.js";
import { describeDependency, readDeclaredPackages } from "./dependencies.js";
import { inspectTargets } from "@/execution/fs/targets.js";

// Validate the entire batch before opening the journal or creating directories.
export const inspectInstallTargets = (cwd: string, targets: string[]) =>
  inspectTargets(
    cwd,
    targets,
    Effect.map(ConfigTag, (config) => config.install.allowOutsideProject),
  );

export const prepareChanges = (
  command: "add" | "update" | "track",
  flags: AddFlags,
  installed: InstalledComponents,
  source: string,
  plan: InstallPlan,
  skipped: PlannedWrite[] = [],
  before?: ReadonlyMap<string, Snapshot>,
) =>
  Effect.gen(function* () {
    const excluded = new Set(
      command !== "update"
        ? skipped
        : plan.plannedWrites.filter(({ item, relativeTarget }) =>
            installed.get(item.name)?.record.skippedPaths?.includes(relativeTarget),
          ),
    );
    const skippedByItem = new Map<string, string[]>();
    for (const write of excluded) {
      const paths = skippedByItem.get(write.item.name) ?? [];
      paths.push(write.relativeTarget);
      skippedByItem.set(write.item.name, paths);
    }
    const plannedWrites = plan.plannedWrites.filter((write) => !excluded.has(write));
    const snapshots =
      before ??
      (yield* inspectInstallTargets(
        flags.cwd,
        plannedWrites.map((write) => write.absoluteTarget),
      )).snapshots;
    const byItem = yield* prepareFiles({ ...plan, plannedWrites }, snapshots, installed);
    const sources = new Map(
      (yield* ConfigTag).plugins
        .filter((plugin) => plugin.type === "source")
        .map((plugin) => ["source:" + plugin.name, plugin]),
    );
    const changes: ComponentChange[] = [];
    for (const item of plan.selectedItems) {
      const change = planComponent(
        source,
        item,
        installed.get(item.name)?.record,
        byItem.get(item.name) ?? [],
        skippedByItem.get(item.name) ?? [],
        command === "track" ? "add" : command,
        Boolean(flags.overwrite),
      );
      const adapter = sources.get(item.sourceMeta.type ?? "");
      if (adapter && item.sourceMeta.originalSource?.startsWith(adapter.scheme + "://"))
        change.sourcePlugin = {
          type: adapter.type,
          apiVersion: adapter.apiVersion,
          name: adapter.name,
          version: adapter.version,
        };
      // Tracking never converts or writes bases for an existing component.
      if (command === "track" && change.previous) {
        changes.push(change);
        continue;
      }
      if (flags.portable && !change.record.portableBases) {
        change.record = { ...change.record, portableBases: true };
        change.changed = true;
      }
      if (change.record.portableBases) {
        for (const file of change.files) {
          if (
            /(?:^|[\\/])(?:\.env(?:\..*)?|\.npmrc|\.netrc|[^/\\]*\.(?:pem|key|p12))$/i.test(
              file.path,
            ) ||
            /-----BEGIN (?:\w+ )?PRIVATE KEY-----/.test(file.content)
          )
            return yield* new ValidationError({
              message: "Refusing to store a sensitive portable base for " + file.path + ".",
            });
          // Check for directory redirects or corrupt immutable entries during
          // previews, before the first write in an unattended installation.
          const current = yield* readPortableBase(flags.cwd, file.hash);
          if (flags.portable && current === undefined) change.changed = true;
        }
      }
      changes.push(change);
    }
    return changes;
  });

export type CandidateReview = {
  candidateId: string;
  externalDependencies: readonly ExternalDependency[];
};

export type Installation = {
  lockHash: string | null;
  plan: ChangeSet;
  documents: DocumentPlan[];
  planId?: string;
  executionPlan?: InstallationExecution;
  candidate?: CandidateReview;
  bases: ComponentChange[];
  declarations: ReadonlyMap<string, string>;
  packages: DependencyPlan;
  warnings: DependencyIssue[];
  skipped: string[];
};

export function noChanges(
  reason: NonNullable<PreviewResult["reason"]>,
  skipped: string[] = [],
  bases: ComponentChange[] = [],
  candidate?: CandidateReview,
) {
  return { reason, skipped, bases, candidate };
}

export const installationGraph = (cwd: string, proposed: ProjectState, previous: ProjectState) =>
  Effect.gen(function* () {
    // Reconciled document evidence may change on a retained owner. It does not
    // make that owner a new root of the requested package operation.
    const graph = installedGraph(cwd, proposed, previous);
    const [cyclic] = graph.cycles;
    if (cyclic)
      return yield* new ValidationError({
        message: `Cyclic registry dependency in the planned installation from ${cyclic.source}: ${cyclic.cycle.join(" -> ")}. Review excluded or skipped components and update them together.`,
      });
    const [missing] = graph.missing;
    if (missing)
      return yield* new ValidationError({
        message: `Missing registry dependency in the planned installation from ${missing.component.source}: ${missing.component.name} requires ${JSON.stringify(missing.dependency)}.`,
      });
    const unresolved = unresolvedOwnership(graph.unresolved);
    if (unresolved) return yield* unresolved;
    const unverifiedComponents = graph.unverified;
    if (unverifiedComponents.length)
      return yield* new ValidationError({
        message: `Cannot verify registry dependencies for ${unverifiedComponents.map(({ name }) => JSON.stringify(name)).join(", ")}. Review regpick update --diff for these components, update them and retry the original plan.`,
        details: { unverifiedComponents } satisfies ValidationDetails,
      });
    for (const record of graph.required)
      for (const spec of [...(record.dependencies ?? []), ...(record.devDependencies ?? [])])
        if (!isPackageSpec(spec))
          return yield* new ValidationError({
            message: `Invalid dependency specification in registry for ${record.name}: ${JSON.stringify(spec)}`,
          });
    return graph;
  });

export const installationPackages = (
  cwd: string,
  graph: ReturnType<typeof installedGraph>,
  resources: ResourceIndex,
  changes: readonly ComponentChange[],
) =>
  Effect.gen(function* () {
    const declarations = yield* readDeclaredPackages(cwd);
    const result = planPackageResources(resources.packages, declarations, {
      check: graph.required,
      install: changes.map((change) => change.packages),
    });
    return { declarations, ...result };
  });

export const planInstallation = (
  cwd: string,
  previous: ProjectState,
  lockHash: string | null,
  scope: ComponentChange[],
  skipped: string[] = [],
  answers?: DocumentAnswers,
) =>
  Effect.gen(function* () {
    const changes = scope.filter((change) => change.changed);
    const { candidates, ...files } = buildChangeSet(
      cwd,
      previous,
      changes,
      new Date().toISOString(),
    );
    const { resources, next, documents } = yield* prepareResources(
      cwd,
      previous,
      files.next,
      (yield* ConfigTag).install,
      answers,
    );
    const mutations = planFileResources(resources.files, candidates);
    if (mutations instanceof ValidationError) return yield* mutations;
    const plan: ChangeSet = { ...files, next, mutations };
    const graph = yield* installationGraph(cwd, files.next, previous);
    yield* verifyImports(plan);
    const { declarations, packages, conflicts, unverified } = yield* installationPackages(
      cwd,
      graph,
      resources,
      changes,
    );
    if (conflicts.length)
      return yield* new ValidationError({
        message: `Dependency conflict detected.\n${conflicts.map(describeDependency).join("\n")}\nInstallation stopped before writing files.`,
        details: { conflicts } satisfies ValidationDetails,
      });
    return {
      plan,
      lockHash,
      documents,
      bases: scope,
      declarations,
      packages,
      warnings: unverified,
      skipped,
    };
  });
