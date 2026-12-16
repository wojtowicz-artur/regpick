import { Effect } from "effect";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockPrompt } from "@/__tests__/helpers/integration.js";
import { computeHash } from "@/core/hash.js";
import { ConfigTag } from "@/configuration/port.js";
import { FileSystemError, InstallError, UserCancelled } from "@/core/errors.js";
import { planComponent } from "@/domain/changeSet.js";
import { installationExecution } from "@/engine/executionPlan.js";
import { preparePackages } from "@/project/packages.js";
import { planInstallation } from "../changes.js";
import * as pathPolicy from "@/domain/pathPolicy.js";
import { buildInstallPlan } from "@/domain/addPlan.js";
import { DEFAULT_CONFIG } from "@/domain/configModel.js";
import type { JournalEntry } from "@/execution/journal/schema.js";
import type { RegistryItem, ProjectState, ResolvedRegpickConfig } from "@/domain/models/index.js";
import { JournalPort } from "@/execution/journal/port.js";
import { LockfileService } from "@/execution/lockfile/service.js";
import { LockfilePort } from "@/execution/lockfile/port.js";
import { FileWriter } from "@/execution/fileWriter.js";
import { createNodeFileSystemLive } from "@/execution/fs/node.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { approveDependencies } from "@/interfaces/cli/install.js";
import { approveInstallation } from "@/project/add.js";
import { commitChanges } from "@/transactions/commit.js";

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
    const config = cwdConfig;
    const resolve = vi.spyOn(pathPolicy, "resolveOutputPathFromPolicy");
    const plan = Effect.runSync(buildInstallPlan([item], cwd, config));
    prompt.resolveConflicts.mockReturnValue(
      Effect.succeed({ skipped: [plan.plannedWrites[0]], writes: [] }),
    );
    const result = await Effect.runPromise(
      approveInstallation(plan, { cwd }, { roots: [item], installed: new Map() }, prompt).pipe(
        Effect.provideService(ConfigTag, config),
        Effect.provide(createNodeFileSystemLive()),
      ),
    );
    expect(resolve).toHaveBeenCalledTimes(2);
    resolve.mockRestore();
    expect(prompt.resolveConflicts).toHaveBeenCalledWith([plan.plannedWrites[0]], "prompt");
    expect(prompt.confirmInstall).toHaveBeenCalledWith(
      expect.objectContaining({ plannedWrites: [plan.plannedWrites[1]] }),
    );
    expect(result.snapshots.get(plan.plannedWrites[0].absoluteTarget)?.hash).toBe(
      computeHash("original"),
    );
    expect(result.snapshots.get(plan.plannedWrites[1].absoluteTarget)?.hash).toBeNull();
  });

  it("detects the package manager once and plans commands for the approved manager", async () => {
    const prompt = createMockPrompt();
    const detect = vi.fn(() => true);
    const commands = [{ command: "custom", args: ["add", "react"] }];
    const buildInstallCommands = vi.fn(() => commands);
    const config: ResolvedRegpickConfig = {
      ...cwdConfig,
      plugins: [
        {
          type: "package-manager",
          apiVersion: 1,
          version: "1",
          name: "custom",
          detect,
          buildInstallCommands,
        },
      ],
    };
    const request = planComponent("registry.json", item, undefined, [], [], "add", false);
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const execution = yield* preparePackages(request.packages, { cwd });
        const allowed = yield* approveDependencies(request.packages, { cwd }, execution);
        return { allowed, commands: execution.commands };
      }).pipe(
        Effect.provideService(ConfigTag, config),
        Effect.provideService(PromptPort, prompt),
        Effect.provide(createNodeFileSystemLive()),
      ),
    );
    expect(detect).toHaveBeenCalledOnce();
    expect(prompt.confirmDependencyInstall).toHaveBeenCalledWith(["react"], [], "custom");
    expect(buildInstallCommands).toHaveBeenCalledWith(["react"], []);
    expect(result).toEqual({ allowed: true, commands });
  });

  it("stops on cancellation before asking to install dependencies", async () => {
    const prompt = createMockPrompt();
    const plan = Effect.runSync(buildInstallPlan([item], cwd, cwdConfig));
    prompt.confirmInstall.mockReturnValue(Effect.fail(new UserCancelled({ message: "cancelled" })));
    const result = await Effect.runPromise(
      approveInstallation(plan, { cwd }, { roots: [item], installed: new Map() }, prompt).pipe(
        Effect.provideService(ConfigTag, cwdConfig),
        Effect.provide(createNodeFileSystemLive()),
        Effect.result,
      ),
    );
    expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: "UserCancelled" } });
    expect(prompt.confirmDependencyInstall).not.toHaveBeenCalled();
  });

  it.each([
    "success",
    "packages declined",
    "journal failure",
    "flush failure",
    "lockfile failure",
    "deps failure",
  ] as const)("commits in order on %s", async (scenario) => {
    const calls: string[] = [];
    const previous: ProjectState = { components: {} };
    const physicalRoot = await realpath(cwd);
    const mutations = ["old.ts", "new.ts"].map((file) => ({
      id: path.join(cwd, file),
      path: file,
      content: "updated",
      hash: computeHash("updated"),
      before: {
        resolved: path.join(physicalRoot, file),
        hash: file === "old.ts" ? computeHash("original") : null,
      },
    }));
    const record = (step: string) =>
      Effect.sync(() => {
        calls.push(step);
      });
    const fail = Effect.fail(new FileSystemError({ message: "write failed" }));
    const entries: JournalEntry[] = [];
    const change = planComponent("registry.json", item, undefined, mutations, [], "add", true);
    const { plan, documents } = await Effect.runPromise(
      planInstallation(cwd, previous, null, [change]).pipe(
        Effect.provideService(ConfigTag, cwdConfig),
        Effect.provide(createNodeFileSystemLive()),
      ),
    );
    const result = await Effect.runPromise(
      commitChanges({
        command: "add",
        cwd,
        lockHash: null,
        next: plan.next,
        executionPlan: installationExecution(plan, documents, {
          kind: "install",
          manager: "npm",
          commands: [{ command: "npm", args: ["install", "react"] }],
        }),
        allowOutside: false,
        installPackages:
          scenario === "packages declined"
            ? undefined
            : (target, commands) => {
                expect(calls.at(-1)).toBe("commit_lockfile");
                return Effect.gen(function* () {
                  expect(target).toBe(cwd);
                  expect(commands).toEqual([{ command: "npm", args: ["install", "react"] }]);
                  yield* record("deps").pipe(
                    Effect.andThen(
                      scenario === "deps failure"
                        ? Effect.fail(new InstallError({ message: "install failed" }))
                        : Effect.void,
                    ),
                  );
                });
              },
      }).pipe(
        Effect.provideService(JournalPort, {
          read: () => Effect.succeed(null),
          write: (entry) => {
            entries.push(entry);
            return record("journal").pipe(
              Effect.andThen(scenario === "journal failure" ? fail : Effect.void),
              Effect.as({ id: entry.id, hash: "initial" }),
            );
          },
          readLockfileBackup: () => Effect.die("Unexpected recovery"),
          checkRollback: () => Effect.die("Unexpected recovery"),
          restore: () => Effect.void,
          updateStep: ({ id }, step) => record(step).pipe(Effect.as({ id, hash: step })),
          clear: () => record("clear"),
        }),
        Effect.provideService(FileWriter, {
          write: () =>
            record("flush").pipe(Effect.andThen(scenario === "flush failure" ? fail : Effect.void)),
        }),
        Effect.provideService(LockfilePort, {
          read: LockfileService.read,
          removeCreated: () => record("remove-created-lockfile"),
          write: (...args) =>
            record("lockfile").pipe(
              Effect.andThen(
                scenario === "lockfile failure" ? fail : LockfileService.write(...args),
              ),
            ),
        }),
        Effect.provide(createNodeFileSystemLive()),
        Effect.result,
      ),
    );
    expect(entries[0].plannedFiles).toEqual([path.join(physicalRoot, "new.ts")]);
    expect(entries[0].plannedHashes).toEqual({
      [path.join(physicalRoot, "new.ts")]: computeHash("updated"),
    });
    expect(entries[0].backups).toEqual([
      { path: "old.ts", before: computeHash("original"), after: computeHash("updated") },
    ]);
    expect(entries[0].installDependencies).toBe(scenario !== "packages declined");
    expect(entries[0].lockfileWasAbsent).toBe(true);
    const steps = [
      "journal",
      "flush",
      "commit_files",
      "lockfile",
      "commit_lockfile",
      ...(scenario === "packages declined" ? [] : ["deps", "reconcile_deps"]),
      "clear",
    ];
    const success = scenario === "success" || scenario === "packages declined";
    const lastStep = success ? "clear" : scenario.split(" ")[0];
    expect(result._tag).toBe(success ? "Success" : "Failure");
    expect(calls).toEqual(steps.slice(0, steps.indexOf(lastStep) + 1));
  });
});
