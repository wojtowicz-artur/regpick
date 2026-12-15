import type { RegpickLockfile } from "@/domain/models/state.js";
import { registryFilterIds, registryId } from "@/domain/registrySource.js";
import path from "node:path";
import { projectPath } from "@/execution/fs/projectPath.js";
import { isProjectFile } from "@/domain/pathPolicy.js";

// Map only an alias of the project root. Keep registry symlinks below it
// distinct, and allow selection even after the manifest has been removed.
export function registryFilter<T extends { cwd: string; registry?: string }>(
  flags: T,
  lockfile: RegpickLockfile,
  sources: Record<string, string>,
) {
  const { cwd, registry } = flags;
  if (!registry || !path.isAbsolute(registry) || isProjectFile(cwd, registry)) return flags;
  // Never redirect an explicit source already tracked under that spelling.
  const ids = registryFilterIds(registry, cwd);
  if (
    Object.hasOwn(sources, registry) ||
    Object.values(lockfile.components).some(
      ({ source }) => source && ids.has(registryId(source, cwd)),
    )
  )
    return flags;
  const root = projectPath(cwd);
  let parent = path.resolve(registry);
  while (parent !== path.dirname(parent)) {
    if (projectPath(parent) === root)
      return { ...flags, registry: path.resolve(cwd, path.relative(parent, registry)) };
    parent = path.dirname(parent);
  }
  return flags;
}
