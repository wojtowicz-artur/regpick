import path from "node:path";
import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import type { PackIntent } from "@/domain/models/intent.js";
import { isStatePath } from "@/domain/models/state.js";
import { isGitMetadata } from "@/domain/pathPolicy.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { countLabel } from "@/interfaces/terminal.js";
import { inspectBuild } from "@/workflows/shadcnBuild.js";

const invalid = (message: string) => new ValidationError({ message });
export const packBuild = (intent: PackIntent) =>
  Effect.gen(function* () {
    const { dir, seen, result, content } = yield* inspectBuild(intent);
    if (!content) {
      const issue = result.issues[0];
      return yield* invalid(
        issue.component +
          ": " +
          issue.message +
          " Run validate on the build directory with --format shadcn for details.",
      );
    }
    const { cwd, force } = intent.flags;
    const output = path.resolve(cwd, intent.output);
    const fs = yield* FileSystemPort;
    const file = yield* fs.inspectPath(output);
    const relative = path.relative(cwd, output);
    const resolved = path.relative((yield* fs.inspectPath(cwd)).resolved, file.resolved);
    if (
      !output.endsWith(".json") ||
      /^(?:package|package-lock|components|[jt]sconfig)\.json$/i.test(path.basename(output)) ||
      isStatePath(path.basename(output)) ||
      [relative, resolved].some(
        (p) => isStatePath(p) || isGitMetadata(p) || /(?:^|[\\/])\.regpick[\\/]bases[\\/]/i.test(p),
      ) ||
      (path.dirname(file.resolved) === dir &&
        seen.has(path.basename(file.resolved, ".json").toLowerCase()))
    )
      return yield* invalid(
        "Choose a separate .json candidate outside the build inputs, project state and configuration.",
      );
    if (file.exists && (!force || !file.regular))
      return yield* invalid(
        "Choose a new candidate file or use --force to replace a regular file.",
      );
    // Publish complete bytes only. Even with --force a concurrent edit or
    // newly created file must survive the review and write window.
    const expectedHash = file.exists ? computeHash(yield* fs.readFile(file.resolved)) : null;
    yield* fs.ensureDir(path.dirname(file.resolved));
    yield* fs.writeFile(file.resolved, content, { expectedHash });
    const prompt = yield* PromptPort;
    yield* prompt.success("Packed " + countLabel(result.componentCount, "item") + " to " + output);
    if (result.build.checked < result.build.total)
      yield* prompt.info(
        "Selected " +
          result.build.checked +
          " of " +
          result.build.total +
          " registry items including dependencies.",
      );
    yield* prompt.info("Candidate SHA-256: " + result.build.candidateId);
    if (result.build.externalDependencies.length)
      yield* prompt.info(
        "External dependencies are not included: " + result.build.externalDependencies.join(", "),
      );
  });
