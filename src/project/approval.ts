import path from "node:path";
import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import type { Snapshot } from "@/domain/changeSet.js";
import { componentsSource } from "@/domain/namespaces.js";
import type { UpdateIntent } from "@/domain/models/intent.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { ConfigTag } from "@/interfaces/config/port.js";
import { documentInputs, type InstallationExecution } from "@/engine/executionPlan.js";
import type { Installation } from "@/workflows/changes.js";
import type { Decision } from "@/engine/review.js";

// Preserve operation and dependency order but ignore object property order.
// The digest is an equality check. It never grants permission to apply a plan.
export function fingerprint(value: unknown) {
  return computeHash(
    JSON.stringify(value, (_key, entry: unknown) => {
      if (entry && typeof entry === "object" && !Array.isArray(entry))
        return Object.fromEntries(
          Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        );
      return entry;
    }),
  );
}

export const changedPlan = () =>
  new ValidationError({
    message:
      "The update no longer matches --expect-plan. Review a new update --diff before applying changes.",
  });

export function configIdentity({ registry, install, resolve, plugins }: typeof ConfigTag.Service) {
  return {
    registry,
    install,
    resolve,
    plugins: plugins.map((plugin) => ({
      type: plugin.type,
      name: plugin.name,
      ...("apiVersion" in plugin && { apiVersion: plugin.apiVersion, version: plugin.version }),
      ...(plugin.type === "source" && { scheme: plugin.scheme }),
    })),
  };
}

export type ApprovalScope =
  | { kind: "update" }
  | { kind: "add"; skippedInputs: readonly { path: string; before: Snapshot }[] };

export const installationPlanId = (
  flags: UpdateIntent["flags"],
  pending: Installation,
  executionPlan: InstallationExecution,
  decisions: readonly Decision[],
  operation: ApprovalScope,
) =>
  Effect.gen(function* () {
    const { plan, bases, packages, declarations, warnings } = pending;
    const { cwd } = flags;
    const config = yield* ConfigTag;
    const fs = yield* FileSystemPort;
    const { resolved: root } = yield* fs.inspectPath(cwd);
    const hasPackages = packages.dependencies.length + packages.devDependencies.length > 0;
    const inputs: string[] = [];
    if (bases.some((change) => change.source === componentsSource))
      inputs.push("components.json", "tsconfig.json", "tsconfig.app.json", "jsconfig.json");
    if (hasPackages)
      inputs.push(
        "package.json",
        "package-lock.json",
        "pnpm-lock.yaml",
        "yarn.lock",
        "bun.lock",
        "bun.lockb",
      );
    const configFiles: Record<string, string | null> = {};
    for (const name of inputs) {
      const file = path.join(cwd, name);
      configFiles[name] = (yield* fs.pathExists(file))
        ? computeHash(yield* fs.readFile(file))
        : null;
    }
    const files = new Map(
      executionPlan.targets.filter((op) => op.resource === "file").map((op) => [op.id, op]),
    );
    const scope = bases.map((change) => ({
      source: change.source,
      item: {
        name: change.item.name,
        version: change.item.version ?? null,
        type: change.item.type,
        description: change.item.description,
        title: change.item.title,
        adapter: change.item.sourceMeta.type,
        origin: change.item.sourceMeta.originalSource,
        inheritedHash: change.item.sourceMeta.inheritedHash,
        files: change.item.files.map(({ content, ...file }) => ({
          ...file,
          ...(content !== undefined && { hash: computeHash(content) }),
        })),
      },
      changed: change.changed,
      // These records precede buildChangeSet's generated installation timestamp.
      record: change.record,
      detached: change.detached,
      files: change.files.map((file) => {
        const target = files.get(file.id);
        return {
          path: file.path,
          target: path.relative(root, file.before.resolved).split(path.sep).join("/"),
          action: file.action,
          issue: file.mergeIssue,
          before: file.before.hash,
          incoming: file.hash,
          after: target ? target.after : file.before.hash,
        };
      }),
    }));
    return fingerprint({
      format: operation.kind === "add" ? "regpick.add.v1" : "regpick.update.v2",
      ...(operation.kind === "add" && { skippedInputs: operation.skippedInputs }),
      execution: executionPlan.packages,
      decisions: [...decisions].sort((a, b) => a.id.localeCompare(b.id)),
      options: {
        merge: !!flags.merge,
        overwrite: !!flags.overwrite,
        saveBase: !!(flags.merge || flags.portable || flags.saveBase),
        portable: !!flags.portable,
        skipPackages: !!flags.offline && hasPackages,
        registry: flags.registry ?? null,
        components: [...(flags.components ?? [])].sort(),
        exclude: [...(flags.exclude ?? [])].sort(),
      },
      project: { ...configIdentity(config), configFiles },
      previous: plan.previous,
      ...documentInputs(executionPlan),
      scope,
      packages,
      warnings,
      declarations: Object.fromEntries(declarations),
    });
  });
