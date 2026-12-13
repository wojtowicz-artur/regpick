import { Effect, Result } from "effect";
import {
  buildInstallPlan,
  hasComponentName,
  resolveRegistryDependencies,
} from "@/domain/addPlan.js";
import { isModule } from "@/domain/localImports.js";
import type { PlannedWrite } from "@/domain/models/plan.js";
import { isPackageSpec } from "@/domain/dependencies.js";
import { planDependencies } from "@/engine/resourcePlan.js";
import type { ValidateIntent } from "@/domain/models/intent.js";
import type { RegistryIssue, ValidationResult } from "@/domain/models/results.js";
import { resolveRegistrySource } from "@/domain/registrySource.js";
import { ConfigTag } from "@/interfaces/config/port.js";
import { RegistryPort } from "@/registry/port.js";
import { groupMembers } from "@/engine/members.js";
import { registryMembers } from "@/domain/resources.js";
import { resolveTargets } from "./targets.js";

// Check the registry as a whole, independently of any packages or components
// installed in the author's project. Keep independent findings in one report.
export const validateRegistry = ({ source, flags: { cwd } }: ValidateIntent) =>
  Effect.gen(function* () {
    const registry = yield* RegistryPort;
    const config = yield* ConfigTag;
    const manifest = yield* registry.loadManifest(
      resolveRegistrySource(source, config.registry.sources),
    );
    const { items } = manifest;
    const issues: RegistryIssue[] = [];
    const names = new Set(items.map((item) => item.name));
    const documents = new Set<string>();
    const { properties, variables } = registryMembers(items);
    for (const members of [properties, variables]) {
      for (const member of members.values()) documents.add(member.path);
      try {
        groupMembers([...members.values()]);
      } catch (error) {
        issues.push({
          code: "invalid_target",
          message: error instanceof Error ? error.message : "Invalid document claims.",
        });
      }
    }
    for (const [index, item] of items.entries()) {
      if (!hasComponentName(item)) issues.push({ code: "invalid_name", index });
      for (const dependency of new Set(item.registryDependencies)) {
        if (!names.has(dependency))
          issues.push({ code: "missing_registry_dependency", component: item.name, dependency });
      }
      for (const spec of [...(item.dependencies ?? []), ...(item.devDependencies ?? [])]) {
        if (!isPackageSpec(spec))
          issues.push({ code: "invalid_package", component: item.name, spec });
      }
    }
    const graph = yield* Effect.result(resolveRegistryDependencies(items, items));
    if (Result.isFailure(graph))
      issues.push({ code: "dependency_cycle", message: graph.failure.message });

    const targets = yield* buildInstallPlan(items, cwd, config).pipe(
      Effect.tap(({ plannedWrites }) =>
        resolveTargets(
          cwd,
          [...plannedWrites.map((write) => write.absoluteTarget), ...documents],
          Effect.succeed(config.install.allowOutsideProject),
        ),
      ),
      Effect.result,
    );
    if (Result.isFailure(targets))
      issues.push({ code: "invalid_target", message: targets.failure.message });

    const { conflicts } = planDependencies(items, new Map());
    for (const issue of conflicts) issues.push({ code: "dependency_conflict", ...issue });

    const files = items.flatMap((item) => item.files.map((file, index) => ({ item, file, index })));
    const plan = Result.isSuccess(targets) ? targets.success : undefined;
    const writes = new Map(plan?.plannedWrites.map((write) => [write.sourceFile, write]));
    const { relativeImports, registryImportIssues } = yield* Effect.promise(
      () => import("@/domain/registryImports.js"),
    );
    const imports = new Map<PlannedWrite, ReturnType<typeof relativeImports>>();
    const failures = yield* Effect.forEach(
      files,
      ({ item, file, index }) =>
        registry.loadFileContent(file, item).pipe(
          Effect.match({
            onSuccess: (content): RegistryIssue | null => {
              const write = writes.get(file);
              if (!write || !isModule(write.relativeTarget)) return null;
              try {
                const values = relativeImports(content, write.relativeTarget);
                if (values.length) imports.set(write, values);
                return null;
              } catch {
                return {
                  code: "invalid_module",
                  component: item.name,
                  file: write.relativeTarget,
                  affected: [item.name],
                  message: "Cannot parse module imports.",
                };
              }
            },
            onFailure: (error): RegistryIssue => ({
              code: "unreadable_file",
              component: item.name,
              file: file.url || file.path || file.target || `files[${index}]`,
              message: error.message,
            }),
          }),
        ),
      { concurrency: 8 },
    );
    for (const failure of failures) if (failure) issues.push(failure);
    if (plan && Result.isSuccess(graph) && !graph.success.missingDependencies.length)
      issues.push(...registryImportIssues(plan, imports));

    return {
      command: "validate",
      status: issues.length ? "issues_found" : "ok",
      source: manifest.source,
      componentCount: items.length,
      fileCount: files.length,
      issues,
    } satisfies ValidationResult;
  });
