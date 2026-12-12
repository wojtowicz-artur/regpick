import { Effect } from "effect";
import path from "node:path";

import type { RegistryFile, RegistryItem, ResolvedRegpickConfig } from "@/domain/models/index.js";

import { appError, type AppError } from "@/core/errors.js";

function normalizeSlashes(relativePath: string): string {
  return relativePath.replace(/\\/g, "/");
}

export function isGitMetadata(relative: string): boolean {
  return /(?:^|[\\/])\.git(?:[\\/]|$)/i.test(relative);
}

export function isProjectFile(projectRoot: string, file: string): boolean {
  const relative = path.relative(projectRoot, file);
  return (
    relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

export const resolveOutputPathFromPolicy = (
  item: RegistryItem,
  file: RegistryFile,
  cwd: string,
  config: ResolvedRegpickConfig,
): Effect.Effect<{ absoluteTarget: string; relativeTarget: string }, AppError> =>
  Effect.gen(function* () {
    const typeKey = file.type || item.type || "registry:file";
    const mappedBase = config.resolve.targets[typeKey];
    const preferManifestTarget = config.registry.preferManifestTarget;
    const fallbackFileName = path.basename(file.path || `${item.name}.txt`);

    let relativeTarget: string;
    if (preferManifestTarget && file.target) {
      relativeTarget = file.target;
    } else if (mappedBase) {
      relativeTarget = path.join(mappedBase, fallbackFileName);
    } else if (file.target) {
      relativeTarget = file.target;
    } else {
      relativeTarget = path.join("src", fallbackFileName);
    }

    // Allow custom path resolvers to override the fallback logic
    for (const resolver of config.plugins) {
      if (resolver.type !== "path-resolver") continue;
      const resolved = resolver.resolve(file, item, relativeTarget, config);
      if (resolved) {
        relativeTarget = resolved;
        break;
      }
    }

    const absoluteTarget = path.resolve(cwd, normalizeSlashes(relativeTarget));
    if (!config.install.allowOutsideProject && !isProjectFile(cwd, absoluteTarget)) {
      return yield* appError(
        "ValidationError",
        `Refusing to write outside project: ${absoluteTarget}`,
      );
    }

    return yield* Effect.succeed({
      absoluteTarget,
      relativeTarget: normalizeSlashes(path.relative(cwd, absoluteTarget)),
    });
  });
