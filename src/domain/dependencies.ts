import type { DependencyPlan } from "./models/plan.js";

// Installation respects explicitly requested versions. Doctor checks declarations by name.
export function planDependencies(
  requests: readonly Partial<DependencyPlan>[],
  declared: ReadonlyMap<string, string>,
  matchBy: "spec" | "name",
): DependencyPlan {
  function missing(spec: string) {
    // Keep arbitrary manager-specific specs intact.
    const match = /^(@[^/\s]+\/[^@\s]+|[^@/\s]+)(?:@(.+))?$/.exec(spec);
    if (!match || !declared.has(match[1])) return true;
    return Boolean(matchBy === "spec" && match[2] && declared.get(match[1]) !== match[2]);
  }

  const dependencies = new Set(requests.flatMap((r) => r.dependencies ?? []).filter(missing));
  const devDependencies = new Set(
    requests
      .flatMap((r) => r.devDependencies ?? [])
      .filter((spec) => !dependencies.has(spec) && missing(spec)),
  );
  return { dependencies: [...dependencies], devDependencies: [...devDependencies] };
}
