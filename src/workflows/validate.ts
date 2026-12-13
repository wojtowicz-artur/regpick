import { Effect, Result } from "effect";
import {
  buildInstallPlan,
  hasComponentName,
  resolveRegistryDependencies,
} from "@/domain/addPlan.js";
import { isPackageSpec } from "@/domain/dependencies.js";
import { planDependencies } from "@/engine/resourcePlan.js";
import type { ValidateIntent } from "@/domain/models/intent.js";
import type { RegistryIssue, ValidationResult } from "@/domain/models/results.js";
import { resolveRegistrySource } from "@/domain/registrySource.js";
import { ConfigTag } from "@/interfaces/config/port.js";
import { RegistryPort } from "@/registry/port.js";
import { groupMembers } from "@/engine/members.js";
import { cssKey, registryProperties } from "@/domain/resources.js";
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
    const variables = new Map<string, string>();
    const documents = new Set<string>();
    const properties = registryProperties(items);
    for (const property of properties.values()) documents.add(property.path);
    try {
      groupMembers(properties.values());
    } catch (error) {
      issues.push({
        code: "invalid_target",
        message: error instanceof Error ? error.message : "Invalid jsonProperties.",
      });
    }
    for (const [index, item] of items.entries()) {
      for (const variable of item.cssVariables ?? []) {
        const { path, selector, name, value } = variable;
        documents.add(path);
        const key = cssKey(variable);
        if (variables.has(key) && variables.get(key) !== value) {
          issues.push({
            code: "invalid_target",
            message: `Conflicting cssVars requirements for ${path} ${selector} ${name}.`,
          });
        }
        variables.set(key, value);
      }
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
      Effect.flatMap(({ plannedWrites }) =>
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
    const failures = yield* Effect.forEach(
      files,
      ({ item, file, index }) =>
        registry.loadFileContent(file, item).pipe(
          Effect.match({
            onSuccess: () => null,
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

    return {
      command: "validate",
      status: issues.length ? "issues_found" : "ok",
      source: manifest.source,
      componentCount: items.length,
      fileCount: files.length,
      issues,
    } satisfies ValidationResult;
  });
