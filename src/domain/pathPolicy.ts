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
  return isProjectRelativePath(path.relative(projectRoot, file));
}

// Only pass the normalized result of path.relative, never a raw registry path.
export function isProjectRelativePath(relative: string): boolean {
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
    const targets = config.resolve.targets;
    const mappedBase = Object.hasOwn(targets, typeKey) ? targets[typeKey] : undefined;
    const preferManifestTarget = config.registry.preferManifestTarget;

    let relativeTarget: string;
    if (file.target && (preferManifestTarget || !mappedBase)) {
      relativeTarget = file.target;
    } else {
      // win32.basename handles both separators. Never let a source directory
      // become part of the destination when mapping a type to a directory.
      const name = path.win32.basename(file.path || `${item.name}.txt`);
      if (!name || name === "." || name === "..")
        return yield* appError(
          "ValidationError",
          `Missing output filename for ${item.name}. Provide a file target.`,
        );
      relativeTarget = path.join(mappedBase || "src", name);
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
    const relative = path.relative(cwd, absoluteTarget);
    if (!config.install.allowOutsideProject && !isProjectRelativePath(relative)) {
      return yield* appError(
        "ValidationError",
        `Refusing to write outside project: ${absoluteTarget}`,
      );
    }

    return yield* Effect.succeed({
      absoluteTarget,
      relativeTarget: normalizeSlashes(relative),
    });
  });
