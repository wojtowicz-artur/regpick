import path from "node:path";
import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import type { ChangeSet } from "@/domain/changeSet.js";
import { isCodeImport, isModule, moduleCandidates, relativeModule } from "@/domain/localImports.js";
import { isStatePath } from "@/domain/models/state.js";
import { isGitMetadata, isProjectFile } from "@/domain/pathPolicy.js";
import { FileSystemPort } from "@/execution/fs/port.js";

// Only inspect paths in this project. A host-supplied module never becomes
// managed, and neither its contents nor any missing catalog item are fetched.
export const verifyImports = (plan: ChangeSet) =>
  Effect.gen(function* () {
    const { cwd, mutations } = plan;
    const files = [...mutations].filter(
      ([file, write]) => isModule(file.path) && /\b(import|from|require)\b/.test(write.content),
    );
    if (!files.length) return;
    const { moduleSpecifiers } = yield* Effect.promise(
      () => import("@/domain/moduleSpecifiers.js"),
    );
    const fs = yield* FileSystemPort;
    const { resolved: root } = yield* fs.inspectPath(cwd);
    const available = new Set([...mutations.keys()].map((file) => file.path));
    for (const [file, write] of files) {
      const imports = yield* Effect.try({
        try: () =>
          moduleSpecifiers(write.content, file.path).map(({ value }) => ({
            value,
            target: relativeModule(file.path, value) ?? file.resolveAlias?.(value),
          })),
        catch: () =>
          new ValidationError({ message: "Cannot resolve imports in " + file.path + "." }),
      });
      for (const { value, target } of imports) {
        if (
          !target ||
          !isCodeImport(target) ||
          isGitMetadata(target) ||
          isStatePath(target) ||
          !isProjectFile(cwd, path.resolve(cwd, target))
        )
          continue;
        const paths = moduleCandidates(target);
        if (paths.some((candidate) => available.has(candidate))) continue;
        for (const candidate of paths) {
          const info = yield* fs.inspectPath(path.resolve(cwd, candidate));
          const physical = path.relative(root, info.resolved);
          if (
            info.exists &&
            info.regular &&
            isProjectFile(root, info.resolved) &&
            !isGitMetadata(physical) &&
            !isStatePath(physical)
          ) {
            available.add(candidate);
            break;
          }
        }
        if (!paths.some((candidate) => available.has(candidate)))
          return yield* new ValidationError({
            message:
              "Missing local import in " +
              file.path +
              ": " +
              JSON.stringify(value) +
              ". Check registryDependencies or provide the module in the project before retrying.",
          });
      }
    }
  });
