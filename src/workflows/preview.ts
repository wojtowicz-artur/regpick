import { Effect } from "effect";
import { stripVTControlCharacters } from "node:util";
import type { DependencyPlan } from "@/domain/models/plan.js";
import type { ChangeSet } from "@/domain/changeSet.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";

export const showPreview = (plan: ChangeSet, packages: DependencyPlan, diff: boolean) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    const fs = yield* FileSystemPort;
    const patcher = diff ? yield* Effect.promise(() => import("diff")) : undefined;
    const print = (text: string) => prompt.log(stripVTControlCharacters(text));
    yield* prompt.info("Preview only. No project files or dependencies will be changed.");
    for (const change of plan.changes) {
      yield* print(`${change.item.name} @ ${change.record.version} (${change.source})`);
      for (const file of change.files) {
        yield* print(`  ${file.action.padEnd(10)} ${file.path}`);
        if (!patcher || file.action === "preserve" || file.action === "sync") continue;
        const old =
          file.before.hash === null ? "" : yield* fs.readFile(file.before.resolved, "utf8");
        const patch = patcher.createTwoFilesPatch(
          file.before.hash === null ? "/dev/null" : "a/" + file.path,
          "b/" + file.path,
          typeof old === "string" ? old : new TextDecoder().decode(old),
          file.content,
          undefined,
          undefined,
          { timeout: 1000, context: 3 },
        );
        yield* print(patch ?? "Diff too large. Review this file separately.");
      }
      for (const file of change.detached) yield* print(`  untrack    ${file} (keep on disk)`);
    }
    for (const name of packages.dependencies) yield* print(`  dependency ${name}`);
    for (const name of packages.devDependencies) yield* print(`  dev        ${name}`);
  });
