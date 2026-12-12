import { Effect } from "effect";
import { ConfigTag } from "@/core/context.js";
import { buildInstallPlan } from "@/domain/addPlan.js";
import type {
  ComponentLockItem,
  RegistryItem,
  RegpickLockfile,
  UpdateIntent,
} from "@/domain/models/index.js";
import { groupBySource, hasFileChanges } from "@/domain/updatePlan.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import type { VFSOutput } from "@/execution/vfs/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { RegistryPort } from "@/registry/port.js";
import { commitChanges } from "../commit.js";
import { prepareFiles } from "../files.js";

type Update = {
  item: RegistryItem;
  files: ComponentLockItem["files"];
  output: VFSOutput;
};

const detectUpdates = (lockfile: RegpickLockfile, cwd: string) =>
  Effect.gen(function* () {
    const registry = yield* RegistryPort;
    const config = yield* ConfigTag;
    const prompt = yield* PromptPort;
    const updates: Update[] = [];
    for (const [source, names] of groupBySource(lockfile)) {
      const manifest = yield* registry
        .loadManifest(source)
        .pipe(Effect.catchAll((error) => prompt.warn(error.message).pipe(Effect.as(null))));
      if (!manifest) continue;
      const items = new Map(manifest.items.map((item) => [item.name, item]));
      for (const name of names) {
        const item = items.get(name);
        if (!item) continue;
        const plan = yield* buildInstallPlan([item], cwd, config);
        const { output, filesByItem } = yield* prepareFiles(plan, cwd);
        const files = filesByItem.get(name) ?? [];
        if (hasFileChanges(lockfile.components[name], files)) updates.push({ item, files, output });
      }
    }
    return updates;
  });

export const updateWorkflow = ({ flags }: UpdateIntent) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    const lockfile = yield* LockfilePort;
    const previous = yield* lockfile.read(flags.cwd);
    if (!Object.keys(previous.components).length) {
      return yield* prompt.info("No components installed. Nothing to update.");
    }

    const updates = yield* detectUpdates(previous, flags.cwd);
    if (!updates.length) return yield* prompt.info("No updates found.");

    let approved = updates;
    if (!flags.all && !flags.yes) {
      const names = yield* prompt.multiselect({
        message: "Select components to update",
        options: updates.map(({ item }) => ({ value: item.name, label: item.name })),
      });
      approved = updates.filter(({ item }) => names.includes(item.name));
    }
    if (!approved.length) return yield* prompt.info("No updates approved.");

    const next = { ...previous, components: { ...previous.components } };
    const installedAt = new Date().toISOString();
    for (const { item, files } of approved) {
      const stored = previous.components[item.name];
      next.components[item.name] = {
        ...stored,
        files,
        installedAt,
        version: item.version ?? stored.version,
        dependencies: item.dependencies ?? stored.dependencies,
      };
    }

    yield* commitChanges({
      command: "update",
      cwd: flags.cwd,
      previous,
      next,
      output: {
        mutations: approved.flatMap(({ output }) => output.mutations),
        additionalDeps: approved.flatMap(({ output }) => output.additionalDeps),
      },
    });
    yield* prompt.success(`Updated ${approved.length} components.`);
  });
