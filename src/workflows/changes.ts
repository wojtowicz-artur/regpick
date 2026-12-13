import { Effect } from "effect";
import { isDeepStrictEqual } from "node:util";
import { ValidationError } from "@/core/errors.js";
import { isPackageSpec, planDependencies } from "@/domain/dependencies.js";
import { installedGraph } from "@/domain/registryGraph.js";
import type {
  DependencyIssue,
  ExternalDependency,
  PreviewResult,
  ValidationDetails,
} from "@/domain/models/results.js";
import {
  buildChangeSet,
  type InstalledComponents,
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
  RegpickLockfile,
} from "@/domain/models/index.js";
import { readPortableBase } from "@/execution/portableBases.js";
import { ExecPort } from "@/execution/exec/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { countLabel } from "@/interfaces/terminal.js";
import { commitChanges } from "./commit.js";
import { prepareFiles } from "./files.js";
import { describeFile, saveBases } from "./merge.js";
import { approveDependencies, describeDependency, readDeclaredPackages } from "./dependencies.js";
import { checkOwnership, inspectInstallTargets } from "./targets.js";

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
    const byItem = yield* prepareFiles({ ...plan, plannedWrites }, flags.cwd, snapshots, installed);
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
  plan: ChangeSet;
  planId?: string;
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

export const planInstallation = (
  cwd: string,
  previous: RegpickLockfile,
  scope: ComponentChange[],
  skipped: string[] = [],
) =>
  Effect.gen(function* () {
    const changes = scope.filter((change) => change.changed);
    const plan = buildChangeSet(cwd, previous, changes, new Date().toISOString());
    yield* checkOwnership(cwd, previous, plan.next);
    const graph = installedGraph(cwd, plan.next, previous);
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
    for (const record of graph.required)
      for (const spec of [...(record.dependencies ?? []), ...(record.devDependencies ?? [])])
        if (!isPackageSpec(spec))
          return yield* new ValidationError({
            message: `Invalid dependency specification in registry for ${record.name}: ${JSON.stringify(spec)}`,
          });
    const declarations = yield* readDeclaredPackages(cwd);
    const { packages, conflicts, unverified } = planDependencies(graph.components, declarations, {
      check: graph.required,
      install: changes.map((change) => change.packages),
    });
    if (conflicts.length)
      return yield* new ValidationError({
        message: `Dependency conflict detected.\n${conflicts.map(describeDependency).join("\n")}\nInstallation stopped before writing files.`,
        details: { conflicts } satisfies ValidationDetails,
      });
    return { plan, bases: scope, declarations, packages, warnings: unverified, skipped };
  });

export const applyInstallation = (
  command: "add" | "update",
  flags: AddFlags,
  { plan, bases, declarations, packages, warnings }: Installation,
) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    for (const issue of warnings) yield* prompt.warn(describeDependency(issue));
    const { changes, cwd } = plan;
    const conflicts = changes.flatMap((change) =>
      change.files.filter((file) => file.action === "conflict").map(describeFile),
    );
    if (conflicts.length)
      return yield* new ValidationError({
        message: `Local changes or untracked files conflict with registry files: ${conflicts.join(", ")}. Review them before retrying with --overwrite.`,
      });
    for (const change of changes) {
      if (change.detached.length)
        yield* prompt.warn(`No longer tracked, left on disk: ${change.detached.join(", ")}`);
    }
    const commands = yield* approveDependencies(packages, flags);
    if (
      "expectPlan" in flags &&
      flags.expectPlan &&
      !flags.offline &&
      (packages.dependencies.length || packages.devDependencies.length) &&
      !commands.length
    )
      return yield* new ValidationError({
        message: "The reviewed plan requires package installation. Nothing was applied.",
      });
    if (!isDeepStrictEqual(declarations, yield* readDeclaredPackages(cwd)))
      return yield* new ValidationError({
        message: "Project package declarations changed while planning. Retry the command.",
      });
    if (flags.saveBase || bases.some((change) => change.record.portableBases))
      yield* saveBases(cwd, bases, Boolean(flags.saveBase));
    const installDependencies = commands.length
      ? (yield* ExecPort).installPackages(cwd, commands)
      : undefined;
    yield* commitChanges({
      command,
      plan,
      installDependencies,
    });
    if (command === "update") {
      for (const change of changes)
        for (const file of change.files)
          if (file.action === "merge") yield* prompt.success(`Merged ${file.path}`);
      yield* prompt.success(`Updated ${countLabel(changes.length, "component")}.`);
    }
  });
