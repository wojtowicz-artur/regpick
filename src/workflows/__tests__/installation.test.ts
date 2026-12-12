import { Effect } from "effect";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockPrompt } from "@/__tests__/helpers/integration.js";
import { ConfigTag } from "@/core/context.js";
import { FileSystemError, UserCancelled } from "@/core/errors.js";
import { buildInstallPlan } from "@/domain/addPlan.js";
import { DEFAULT_CONFIG } from "@/domain/configModel.js";
import type {
  JournalEntry,
  RegistryItem,
  RegpickLockfile,
  ResolvedRegpickConfig,
} from "@/domain/models/index.js";
import { JournalPort } from "@/execution/journal/port.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { VFSPort } from "@/execution/vfs/port.js";
import { createNodeFileSystemLive } from "@/interfaces/fs/node.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { approveInstallation } from "../add/steps.js";
import { commitChanges } from "../commit.js";

const item: RegistryItem = {
  name: "button",
  type: "registry:component",
  sourceMeta: {},
  files: [
    { path: "old.ts", target: "old.ts" },
    { path: "new.ts", target: "new.ts" },
  ],
  dependencies: ["react"],
};
const cwdConfig: ResolvedRegpickConfig = { ...DEFAULT_CONFIG, plugins: [] };

describe("installation steps", () => {
  let cwd: string;
  beforeEach(async () => {
    cwd = await mkdtemp(path.join(tmpdir(), "regpick-steps-"));
    await writeFile(path.join(cwd, "old.ts"), "original");
    return () => rm(cwd, { force: true, recursive: true });
  });

  it("checks the planned targets once and confirms only the remaining writes", async () => {
    const prompt = createMockPrompt();
    const resolve = vi.fn(() => undefined);
    const config: ResolvedRegpickConfig = {
      ...cwdConfig,
      plugins: [{ type: "path-resolver", name: "track", resolve }],
    };
    const plan = Effect.runSync(buildInstallPlan([item], cwd, config));
    prompt.resolveConflicts.mockReturnValue(
      Effect.succeed({ skipped: [plan.plannedWrites[0]], writes: [] }),
    );
    prompt.confirmDependencyInstall.mockReturnValue(Effect.succeed(false));
    const result = await Effect.runPromise(
      approveInstallation(plan, { cwd }).pipe(
        Effect.provideService(ConfigTag, config),
        Effect.provideService(PromptPort, prompt),
        Effect.provide(createNodeFileSystemLive()),
      ),
    );
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(prompt.resolveConflicts).toHaveBeenCalledWith([plan.plannedWrites[0]], "prompt");
    expect(prompt.confirmInstall).toHaveBeenCalledWith(
      expect.objectContaining({ plannedWrites: [plan.plannedWrites[1]] }),
    );
    expect(prompt.confirmDependencyInstall).toHaveBeenCalledWith(["react"], [], "npm");
    expect(result.shouldInstallDeps).toBe(false);
  });

  it("stops on cancellation before asking to install dependencies", async () => {
    const prompt = createMockPrompt();
    const plan = Effect.runSync(buildInstallPlan([item], cwd, cwdConfig));
    prompt.confirmInstall.mockReturnValue(Effect.fail(new UserCancelled({ message: "cancelled" })));
    const result = await Effect.runPromise(
      approveInstallation(plan, { cwd }).pipe(
        Effect.provideService(ConfigTag, cwdConfig),
        Effect.provideService(PromptPort, prompt),
        Effect.provide(createNodeFileSystemLive()),
        Effect.either,
      ),
    );
    expect(result).toMatchObject({ _tag: "Left", left: { _tag: "UserCancelled" } });
    expect(prompt.confirmDependencyInstall).not.toHaveBeenCalled();
  });

  it.each(["success", "journal failure", "flush failure"] as const)(
    "commits in order on %s",
    async (scenario) => {
      const calls: string[] = [];
      const previous: RegpickLockfile = { lockfileVersion: 2, components: {} };
      const mutations = ["old.ts", "new.ts"].map((file) => ({
        id: path.join(cwd, file),
        content: "updated",
      }));
      const record = (step: string) =>
        Effect.sync(() => {
          calls.push(step);
        });
      const fail = Effect.fail(new FileSystemError({ message: "write failed" }));
      const entries: JournalEntry[] = [];
      const result = await Effect.runPromise(
        commitChanges({
          command: "add",
          cwd,
          previous,
          next: previous,
          output: { mutations, additionalDeps: [] },
          installDependencies: record("deps"),
        }).pipe(
          Effect.provideService(JournalPort, {
            read: () => Effect.succeed(null),
            write: (entry) => {
              entries.push(entry);
              return record("journal").pipe(
                Effect.zipRight(scenario === "journal failure" ? fail : Effect.void),
              );
            },
            updateStep: (_, step) => record(step),
            clear: () => record("clear"),
          }),
          Effect.provideService(VFSPort, {
            transform: () => Effect.die("unexpected transformation"),
            flush: () =>
              record("flush").pipe(
                Effect.zipRight(scenario === "flush failure" ? fail : Effect.void),
              ),
          }),
          Effect.provideService(LockfilePort, {
            read: () => Effect.succeed(previous),
            write: () => record("lockfile"),
          }),
          Effect.provide(createNodeFileSystemLive()),
          Effect.either,
        ),
      );
      expect(entries[0].plannedFiles).toEqual([path.join(cwd, "new.ts")]);
      if (scenario === "success") {
        expect(result._tag).toBe("Right");
        expect(calls).toEqual([
          "journal",
          "flush",
          "commit_files",
          "lockfile",
          "commit_lockfile",
          "deps",
          "clear",
        ]);
      } else {
        expect(result._tag).toBe("Left");
        expect(calls).toEqual(scenario === "journal failure" ? ["journal"] : ["journal", "flush"]);
      }
    },
  );
});
