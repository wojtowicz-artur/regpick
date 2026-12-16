import { Effect } from "effect";
import { createMockPrompt } from "@/__tests__/helpers/integration.js";
import { planCliUpdate } from "@/interfaces/cli/update.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { ProjectLive } from "@/execution/projectLayer.js";
import { registryLayer } from "@/registryLayer.js";
import { execa } from "execa";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, it, expect, vi } from "vitest";
import { openProject, type UpdatePlan } from "@/config.js";
import { openWriter } from "@/write.js";
import { computeHash } from "@/core/hash.js";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";

let cwd: string;
const bin = path.resolve("bin/regpick.js");
const cli = (...args: string[]) => execa(process.execPath, [bin, ...args], { cwd });
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const write = (file: string, value: string) => writeFile(path.join(cwd, file), value);
const item = (name: string, content: string, registryDependencies: string[] = []) => ({
  name,
  registryDependencies,
  files: [{ path: name + ".ts", target: name + ".ts", content }],
});
const manifest = (...items: (ReturnType<typeof item> & { dependencies?: string[] })[]) =>
  write("registry.json", JSON.stringify({ items }));
const consent = { project: true, packages: "deny" } as const;
const request = { kind: "update", components: ["card", "other"] } as const;
function ready(plan: UpdatePlan) {
  if (plan.status !== "ready") throw new Error(JSON.stringify(plan));
  return plan;
}
function draft(plan: UpdatePlan) {
  if (plan.status !== "needs_decision") throw new Error(JSON.stringify(plan));
  return plan;
}
beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-project-"));
  vi.stubEnv("REGPICK_CACHE_DIR", path.join(cwd, "cache"));
  await manifest(item("card", "base"), item("other", "base"));
  await cli("add", "registry.json", "--all", "--offline", "--yes");
  await manifest(item("card", "new"), item("other", "next"));
  return () => {
    vi.unstubAllEnvs();
    return rm(cwd, { recursive: true, force: true });
  };
});

it.each([3, 4])("rejects v%i on planning and replay of a v5 approval", async (version) => {
  const project = openProject({ cwd });
  const plan = ready(await project.plan(request));
  const previous =
    version === 3
      ? await readFile(path.resolve("src/__tests__/fixtures/lock-0.35.0.json"), "utf8")
      : JSON.stringify({ ...JSON.parse(await read(LOCKFILE_NAME)), lockfileVersion: version });
  await write(LOCKFILE_NAME, previous);
  const rejected = {
    status: "error",
    error: { message: expect.stringContaining(`Unsupported lockfile version ${version}`) },
  };
  expect(await project.plan(request)).toMatchObject(rejected);
  expect(await openWriter({ cwd }).apply(plan.ref, consent)).toMatchObject(rejected);
  expect(await read("card.ts")).toBe("base");
  expect(await read("other.ts")).toBe("base");
  expect(await read(LOCKFILE_NAME)).toBe(previous);
  expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);
});

it("invalidates an update approval even when only the lockfile formatting changes", async () => {
  const plan = ready(await openProject({ cwd }).plan(request));
  const edited = (await read(LOCKFILE_NAME)) + "\n";
  await write(LOCKFILE_NAME, edited);
  expect(await openWriter({ cwd }).apply(plan.ref, consent)).toEqual({ status: "stale" });
  expect(await read("card.ts")).toBe("base");
  expect(await read(LOCKFILE_NAME)).toBe(edited);
  expect(await readdir(cwd)).not.toContain(JOURNAL_NAME);
});

it("distinguishes an absent lockfile from an empty one during add approval", async () => {
  await rm(path.join(cwd, LOCKFILE_NAME));
  await manifest(item("fresh", "new"));
  const plan = await openProject({ cwd }).plan({
    kind: "add",
    registry: "registry.json",
    components: ["fresh"],
  });
  if (plan.status !== "ready") throw new Error(JSON.stringify(plan));
  const empty = JSON.stringify({ lockfileVersion: 5, components: {} });
  await write(LOCKFILE_NAME, empty);
  expect(await openWriter({ cwd }).apply(plan.ref, consent)).toEqual({ status: "stale" });
  expect(await read(LOCKFILE_NAME)).toBe(empty);
  expect(await readdir(cwd)).not.toContain("fresh.ts");
});

it("uses the CLI plan, including merge bases, without taking a write lock for previews", async () => {
  const project = openProject({ cwd });
  const intent = { ...request, merge: true };
  const first = ready(await project.plan(intent));
  const preview = JSON.parse(
    (await cli("update", "card", "other", "--merge", "--json", "--diff")).stdout,
  );
  expect(first.ref.planId).toBe(preview.planId);
  expect(preview).not.toHaveProperty("provenance");
  const detailed = ready(await project.plan(intent, { diff: true, explain: true }));
  expect(detailed.ref).toEqual(first.ref);
  expect(detailed.view.provenance).toHaveLength(2);
  const invalid = { ...intent, explain: true };
  expect(await project.plan(invalid)).toMatchObject({ status: "error" });
  expect(ready(await project.plan(intent, { diff: true })).view).toEqual(preview);
  expect(project).not.toHaveProperty("apply");
  const writer = openWriter({ cwd });
  expect(await writer.apply(first.ref, consent)).toMatchObject({
    status: "applied",
    packages: "none",
  });
  expect(await read("card.ts")).toBe("new");
  expect(await writer.apply(first.ref, consent)).toEqual({ status: "stale" });
  expect(await project.plan(intent)).toMatchObject({ status: "unchanged" });
});

it("round trips decisions, preserving a local edit against the new upstream original", async () => {
  const project = openProject({ cwd });
  const before = await read(LOCKFILE_NAME);
  await write("card.ts", "my card");
  await write("other.ts", "my other");
  const first = draft(await project.plan(request, { diff: true }));
  expect(first.questions).toHaveLength(2);
  expect(first.questions[0].diff).toContain("-my other");
  const second = draft(
    await project.resolve(JSON.parse(JSON.stringify(first)), [
      { id: first.questions[0].id, choice: "registry" },
    ]),
  );
  expect(second.questions).toHaveLength(1);
  expect(second.questions[0]).not.toHaveProperty("diff");
  const plan = ready(
    await project.resolve(second, [{ id: second.questions[0].id, choice: "local" }]),
  );
  const batch = ready(
    await project.resolve(first, [
      { id: first.questions[1].id, choice: "local" },
      { id: first.questions[0].id, choice: "registry" },
    ]),
  );
  expect(batch.ref.planId).toBe(plan.ref.planId);
  expect(plan.view.components.map((c) => c.files.details[0].action)).toEqual([
    "preserve",
    "replace",
  ]);
  expect(await read(LOCKFILE_NAME)).toBe(before);
  expect(await read("other.ts")).toBe("my other");
  expect(JSON.stringify(plan.ref)).not.toContain("my card");
  expect(
    await openWriter({ cwd }).apply(JSON.parse(JSON.stringify(plan.ref)), consent),
  ).toMatchObject({ status: "applied" });
  expect(await read("card.ts")).toBe("my card");
  expect(await read("other.ts")).toBe("next");
  expect(JSON.parse(await read(LOCKFILE_NAME)).components.card.files[0].hash).toBe(
    computeHash("new"),
  );
});

const interactivePlan = (prompt: ReturnType<typeof createMockPrompt>) =>
  Effect.runPromise(
    planCliUpdate({ flags: { cwd, components: [...request.components] } }).pipe(
      Effect.provideService(PromptPort, prompt),
      Effect.provide(registryLayer({ cwd })),
      Effect.provide(ProjectLive),
    ),
  );

it("binds the same conflict IDs and group decisions to CLI and SDK approvals", async () => {
  await write("card.ts", "my card");
  await write("other.ts", "my other");
  const before = await read(LOCKFILE_NAME);
  const project = openProject({ cwd });
  const first = draft(await project.plan(request));
  const ids = first.questions.map(({ id }) => id);
  expect(ids).toHaveLength(2);
  const plan = ready(
    await project.resolve(
      first,
      ids.map((id) => ({ id, choice: "registry" as const })),
    ),
  );
  const prompt = createMockPrompt();
  prompt.select
    .mockReturnValueOnce(Effect.succeed("group"))
    .mockReturnValueOnce(Effect.succeed("registry"));
  const pending = await interactivePlan(prompt);
  expect(prompt.multiselect.mock.calls[0][0].options.map(({ value }) => value)).toEqual(ids);
  expect(prompt.confirm).toHaveBeenCalledOnce();
  expect(pending).toMatchObject({ planId: plan.ref.planId });
  expect(await read("card.ts")).toBe("my card");
  expect(await read("other.ts")).toBe("my other");
  expect(await read(LOCKFILE_NAME)).toBe(before);
});

it("agrees with the interactive CLI on a resolved conflict, including the final plan ID", async () => {
  await write("card.ts", "my card");
  const project = openProject({ cwd });
  const first = draft(await project.plan(request));
  const plan = ready(
    await project.resolve(first, [{ id: first.questions[0].id, choice: "local" }]),
  );
  const prompt = createMockPrompt();
  prompt.select
    .mockReturnValueOnce(Effect.succeed("diff"))
    .mockReturnValueOnce(Effect.succeed("local"));
  const pending = await interactivePlan(prompt);
  expect(prompt.log).toHaveBeenCalledWith(expect.stringContaining("-my card"));
  expect(pending).toMatchObject({ planId: plan.ref.planId });
  expect(await read("card.ts")).toBe("my card");
});

it("removes orphaned packages after skip and keeps a second root's shared dependency", async () => {
  const project = openProject({ cwd });
  await write("card.ts", "my card");
  await manifest(
    item("card", "new", ["shared", "orphan"]),
    item("other", "new", ["shared"]),
    item("shared", "shared"),
    { ...item("orphan", "orphan"), dependencies: ["react@1"] },
  );
  const first = draft(await project.plan(request));
  const plan = ready(
    await project.resolve(first, [{ id: first.questions[0].id, choice: "skip-component" }]),
  );
  expect(plan.view.components.map((c) => c.name)).toEqual(["shared", "other"]);
  expect(plan.execution.kind).toBe("none");
  expect(await openWriter({ cwd }).apply(plan.ref, consent)).toMatchObject({ status: "applied" });
  expect(await read("card.ts")).toBe("my card");
  expect(await read("shared.ts")).toBe("shared");
  expect(await readdir(cwd)).not.toContain("orphan.ts");
});

it("refuses duplicate, unknown and stale answers and rechecks the resolved plan on apply", async () => {
  const project = openProject({ cwd });
  await write("card.ts", "mine");
  const first = draft(await project.plan(request));
  const answer = { id: first.questions[0].id, choice: "registry" } as const;
  for (const answers of [[answer, answer], [{ ...answer, id: "0".repeat(64) }], []])
    expect(await project.resolve(first, answers)).toMatchObject({
      status: "error",
      error: { code: "ValidationError" },
    });
  const plan = ready(await project.resolve(first, [answer]));
  await write("other.ts", "changed while reviewing");
  expect(await project.resolve(first, [answer])).toEqual({ status: "stale" });
  expect(await openWriter({ cwd }).apply(plan.ref, consent)).toEqual({ status: "stale" });
  expect(await read("card.ts")).toBe("mine");
});

it("validates the replay envelope and consent, rejects candidates and leaves recovery alone", async () => {
  const project = openProject({ cwd });
  const writer = openWriter({ cwd });
  const { ref } = ready(await project.plan(request));
  const candidate = { ...request, registry: "registry.json", candidate: "registry.json" };
  expect(await project.plan({ ...request, other: () => {} } as never)).toMatchObject({
    status: "error",
    error: { code: "ValidationError" },
  });
  expect(await project.plan(candidate as never)).toMatchObject({ status: "error" });
  const preview = await project.previewCandidate({
    candidate: "registry.json",
    registry: "registry.json",
  });
  expect(preview).toMatchObject({ command: "update", candidateId: expect.any(String) });
  expect(preview).not.toHaveProperty("planId");
  for (const input of [
    preview,
    { ...ref, request: candidate },
    { ...ref, commands: [] },
    { ...ref, version: 2 },
  ])
    expect(await writer.apply(input as never, consent)).toMatchObject({ status: "error" });
  expect(await writer.apply(ref, { ...consent, project: false } as never)).toMatchObject({
    status: "error",
  });
  await write(JOURNAL_NAME, "incomplete");
  expect(await writer.apply(ref, consent)).toEqual({ status: "recovery_required" });
  expect(await read(JOURNAL_NAME)).toBe("incomplete");
  expect(await read("card.ts")).toBe("base");
});

it("invalidates approval on a manager version change with identical commands", async () => {
  const configure = (version: string) =>
    write(
      "regpick.config.mjs",
      `export default {plugins:[{
    type:"package-manager",apiVersion:1,version:${JSON.stringify(version)},name:"custom",
    detect:()=>true,buildInstallCommands:()=>[{command:process.execPath,args:["-v"]}]
  }]}`,
    );
  await manifest({ ...item("card", "new"), dependencies: ["zod"] }, item("other", "next"));
  await configure("1");
  const project = openProject({ cwd });
  const first = ready(await project.plan(request));
  await configure("2");
  const second = ready(await project.plan(request));
  expect(second.execution.commands).toEqual(first.execution.commands);
  expect(second.ref.planId).not.toBe(first.ref.planId);
  expect(await openWriter({ cwd }).apply(first.ref, { ...consent, packages: "allow" })).toEqual({
    status: "stale",
  });
  expect(await read("card.ts")).toBe("base");
});

it("binds exact manager arguments, executes once and handles separate package consent", async () => {
  await write(
    "regpick.config.mjs",
    `
    import {readFileSync} from "node:fs";
    export default {plugins:[{type: "package-manager", apiVersion: 1, version: "1",name:"custom",
      detect:()=>true, buildInstallCommands:deps=>[{
        command:process.execPath, args:["manager.cjs",readFileSync(new URL("./mode", import.meta.url),"utf8"),...deps]
      }]}]}`,
  );
  await write(
    "manager.cjs",
    'require("node:fs").appendFileSync("calls",process.argv.slice(2).join(","))',
  );
  await manifest({ ...item("card", "new"), dependencies: ["zod"] }, item("other", "next"));
  await write("mode", "first");
  const project = openProject({ cwd });
  const writer = openWriter({ cwd });
  const first = ready(await project.plan(request));
  expect(first.execution.commands[0].args).toEqual(["manager.cjs", "first", "zod"]);
  await write("mode", "second");
  const second = ready(await project.plan(request));
  expect(first.ref.planId).not.toBe(second.ref.planId);
  await expect(
    cli("update", "card", "other", "--expect-plan", first.ref.planId, "--yes"),
  ).rejects.toThrow(/no longer matches/);
  const allow = { ...consent, packages: "allow" } as const;
  expect(await writer.apply(first.ref, allow)).toEqual({ status: "stale" });
  expect(await writer.apply(second.ref, consent)).toMatchObject({ status: "error" });
  expect(await read("card.ts")).toBe("base");
  expect(await readdir(cwd)).not.toContain("calls");
  expect(await writer.apply(second.ref, allow)).toMatchObject({
    status: "applied",
    packages: "installed",
  });
  expect(await read("calls")).toBe("second,zod");
});

it("reports an install failure after committing files and requires recovery before another write", async () => {
  await write(
    "regpick.config.mjs",
    `
    export default {plugins:[{type: "package-manager", apiVersion: 1, version: "1",name:"broken",
      detect:()=>true, buildInstallCommands:()=>[{command:process.execPath,args:["-e","process.exit(1)"]}]}]}`,
  );
  await manifest({ ...item("card", "new"), dependencies: ["zod"] }, item("other", "next"));
  const plan = ready(await openProject({ cwd }).plan(request));
  const writer = openWriter({ cwd });
  expect(await writer.apply(plan.ref, { project: true, packages: "allow" })).toMatchObject({
    status: "packages_failed",
    planId: plan.ref.planId,
    error: { code: "InstallError" },
  });
  expect(await read("card.ts")).toBe("new");
  expect(JSON.parse(await read(JOURNAL_NAME)).lastCompletedStep).toBe("commit_lockfile");
  expect(await writer.apply(plan.ref, consent)).toEqual({ status: "recovery_required" });
});

it("rejects ambiguous source registrations across inline and module plugins", async () => {
  await write(
    "plugin.mjs",
    `export default {type:"source",name:"two",apiVersion:1,version:"1",scheme:"acme",load:async()=>"[]"}`,
  );
  await write(
    "regpick.config.mjs",
    `export default {plugins:[
    {type:"source",name:"one",apiVersion:1,version:"1",scheme:"acme",load:async()=>"[]"},
    "./plugin.mjs"
  ]}`,
  );
  expect(await openProject({ cwd }).list("acme://ui")).toMatchObject({
    status: "error",
    error: { code: "PluginError", message: expect.stringContaining("Duplicate source scheme") },
  });
});

it("rejects references from inline source plugins and invalid transform results", async () => {
  await write(
    "regpick.config.mjs",
    `export default {plugins:[
    {type:"source",name:"one",apiVersion:1,version:"1",scheme:"acme",load:async()=>JSON.stringify({
       items:[{name:"badge",files:[{path:"badge.ts",url:"https://example.invalid/badge"}]}]
    })},
    {type:"file-transform",apiVersion:1,name:"bad",version:"1",transform:()=>undefined}
  ]}`,
  );
  const project = openProject({ cwd });
  expect(await project.list("acme://ui")).toMatchObject({
    status: "error",
    error: { code: "RegistryError", message: expect.stringContaining("inline") },
  });
  expect(await project.plan(request)).toMatchObject({
    status: "error",
    error: { code: "PluginError" },
  });
  expect(await read("card.ts")).toBe("base");
});

it("binds the extension version and defers packages only for an offline plan", async () => {
  const config = (version: string) =>
    write(
      "regpick.config.mjs",
      `export default {plugins:[
    {type:"file-transform",apiVersion:1,name:"banner",version:${JSON.stringify(version)},transform:()=>null}
  ]}`,
    );
  await config("1");
  await manifest({ ...item("card", "new"), dependencies: ["zod"] }, item("other", "next"));
  const project = openProject({ cwd, offline: true });
  const plan = ready(await project.plan(request));
  expect(plan.execution).toEqual({ kind: "offline", commands: [] });
  await config("2");
  const preview = JSON.parse(
    (await cli("update", "card", "other", "--json", "--diff", "--offline", "--explain")).stdout,
  );
  expect(preview.planId).not.toBe(plan.ref.planId);
  expect(preview.provenance[0].plugins).toMatchObject([
    { type: "file-transform", name: "banner", version: "2", changed: false },
  ]);
  const writer = openWriter({ cwd, offline: true });
  expect(await writer.apply(plan.ref, consent)).toEqual({ status: "stale" });
  const reviewed = ready(await project.plan(request));
  expect(reviewed.ref.planId).toBe(preview.planId);
  expect(await writer.apply(reviewed.ref, consent)).toMatchObject({
    status: "applied",
    packages: "deferred",
  });
  expect(await read("card.ts")).toBe("new");
});

it.each(["export const plugin = ", "export default { plugin: "])(
  "rejects indirect plugin exports before planning (%s)",
  async (prefix) => {
    const plugin =
      '{type:"file-transform",apiVersion:1,name:"banner",version:"1",transform:()=>null}';
    await write("regpick.config.json", JSON.stringify({ plugins: ["./banner.mjs"] }));
    await write("banner.mjs", prefix + plugin + (prefix.includes("{") ? "}" : ""));
    const before = await read(LOCKFILE_NAME);
    expect(await openProject({ cwd }).plan(request)).toMatchObject({
      status: "error",
      error: { message: expect.stringContaining("Export the plugin directly") },
    });
    expect(await read(LOCKFILE_NAME)).toBe(before);
  },
);

it.each(["mjs", "cjs"])(
  "rechecks the configured .%s plugin entry when applying in the same process",
  async (ext) => {
    const name = "banner." + ext;
    await write("regpick.config.json", JSON.stringify({ plugins: ["./" + name] }));
    const plugin = (version: string) =>
      write(
        name,
        (ext === "mjs" ? "export default " : "module.exports = ") +
          `{type:"file-transform",apiVersion:1,name:"banner",version:${JSON.stringify(version)},transform:()=>null}`,
      );
    await plugin("1");
    const plan = ready(await openProject({ cwd }).plan(request));
    await plugin("2");
    expect(await openWriter({ cwd }).apply(plan.ref, consent)).toEqual({ status: "stale" });
    expect(await read("card.ts")).toBe("base");
  },
);

it("expands file groups into replayable individual decisions and rejects invalid batches", async () => {
  const project = openProject({ cwd });
  await write("card.ts", "my card");
  await write("other.ts", "my other");
  const input = { kind: "update" as const, components: ["card", "other"] };
  const pending = project.reviewConflicts(input);
  input.components.pop();
  const report = await pending;
  if (report.status !== "reviewed" || !report.draft) throw new Error(JSON.stringify(report));
  expect(report.draft).toEqual(draft(await project.plan(request)));
  const ids = report.draft.questions.map((q) => q.id);
  expect(report.conflicts.map((c) => c.kind === "file" && c.id)).toEqual(ids);
  const choice = "registry";
  const answers = ids.map((id) => ({ id, choice }) as const);
  const batch = ready(await project.resolve(report.draft, [{ ids, choice }]));
  expect(batch.ref).toEqual(ready(await project.resolve(report.draft, answers)).ref);
  expect(batch.ref.answers).toEqual(answers);
  for (const invalid of [[], [ids[0], ids[0]], [ids[0], "0".repeat(64)]])
    expect(await project.resolve(report.draft, [{ ids: invalid, choice }])).toMatchObject({
      status: "error",
    });
  expect(await project.resolve(report.draft, [{ ids, choice }, answers[0]])).toMatchObject({
    status: "error",
  });
  await write("other.ts", "new edit");
  expect(await project.resolve(report.draft, [{ ids, choice }])).toEqual({ status: "stale" });
  expect(await read("card.ts")).toBe("my card");
});

it("lists unverified project dependencies separately from blocking conflicts", async () => {
  await manifest(
    { ...item("card", "next"), dependencies: ["react@^18.0.0"] },
    item("other", "next"),
  );
  await write("package.json", JSON.stringify({ dependencies: { react: "workspace:*" } }));
  const project = openProject({ cwd, offline: true });
  expect(await project.reviewConflicts(request)).toEqual({
    status: "reviewed",
    version: 1,
    total: 0,
    counts: { file: 0, "css-variable": 0, "json-property": 0, package: 0 },
    conflicts: [],
    unverifiedPackages: ["react"],
  });
  const result = await cli("conflicts", "update", "--offline", "--check", "--json");
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ total: 0, unverifiedPackages: ["react"] });
  expect(await project.plan(request)).toMatchObject({ status: "ready" });
});

it.each([
  ["throw new Error('private-detail')", "transform failed for card.ts."],
  ["return undefined", "invalid result for card.ts. Expected text or null."],
])("distinguishes transform failures before writing (%s)", async (body, diagnostic) => {
  const lock = await read(LOCKFILE_NAME);
  await write(
    "regpick.config.mjs",
    `export default {plugins:[
    {type:"file-transform",apiVersion:1,name:"banner",version:"1",async transform(){${body}}}
  ]}`,
  );
  const result = await openProject({ cwd }).plan({ kind: "update", components: ["card"] });
  expect(result).toMatchObject({
    status: "error",
    error: { code: "PluginError", message: expect.stringContaining(diagnostic) },
  });
  expect(JSON.stringify(result)).not.toContain("private-detail");
  expect(await read("card.ts")).toBe("base");
  expect(await read(LOCKFILE_NAME)).toBe(lock);
});

it("replays transforms in configuration order and rejects approval after reordering", async () => {
  const prefix =
    '{type:"file-transform",apiVersion:1,name:"prefix",version:"1",transform:({content})=>"a"+content}';
  const upper =
    '{type:"file-transform",apiVersion:1,name:"upper",version:"1",transform:({content})=>content.toUpperCase()}';
  const configure = (...plugins: string[]) =>
    write("regpick.config.mjs", `export default {plugins:[${plugins.join(",")}]}`);
  const project = openProject({ cwd });
  const writer = openWriter({ cwd });
  await configure(prefix, upper);
  const first = ready(await project.plan(request));
  await configure(upper, prefix);
  expect(await writer.apply(first.ref, consent)).toEqual({ status: "stale" });
  expect(await read("card.ts")).toBe("base");
  const second = ready(await project.plan(request));
  expect(await writer.apply(second.ref, consent)).toMatchObject({ status: "applied" });
  expect(await read("card.ts")).toBe("aNEW");
});

it("binds the ordered plugin configuration across two registries even with identical output", async () => {
  const configure = async (version: string, reverse = false) => {
    const source = `{type:"source",apiVersion:1,name:"studio",scheme:"studio",version:"${version}",
      load:async()=>readFile(new URL("./studio.json", import.meta.url))}`;
    const transform =
      '{type:"file-transform",apiVersion:1,name:"keep",version:"1",transform:()=>null}';
    const plugins = reverse ? [transform, source] : [source, transform];
    await write(
      "regpick.config.mjs",
      `import {readFile} from "node:fs/promises";
      export default {plugins:[${plugins.join(",")}]}`,
    );
  };
  const publish = (content: string) =>
    write("studio.json", JSON.stringify([item("badge", content)]));
  await configure("1");
  await publish("old");
  await cli("add", "studio://ui", "badge", "--yes", "--offline");
  await publish("updated");
  const project = openProject({ cwd, offline: true });
  const writer = openWriter({ cwd, offline: true });
  const preview = async () => ready(await project.plan({ kind: "update" }, { explain: true }));
  const first = await preview();
  const lock = await read(LOCKFILE_NAME);
  const unchanged = async () => {
    expect(await writer.apply(first.ref, consent)).toEqual({ status: "stale" });
    expect(await read(LOCKFILE_NAME)).toBe(lock);
    expect(await read("badge.ts")).toBe("old");
    expect(await read("card.ts")).toBe("base");
    expect(await read("other.ts")).toBe("base");
  };
  await configure("2");
  await unchanged();
  const changed = await preview();
  const origins = changed.view.provenance;
  expect(origins?.find((entry) => entry.component === "badge")?.plugins).toMatchObject([
    { type: "source", name: "studio", version: "2" },
    { type: "file-transform", name: "keep", changed: false },
  ]);
  expect(origins?.find((entry) => entry.component === "card")?.plugins).toMatchObject([
    { type: "file-transform", name: "keep", changed: false },
  ]);
  await configure("1", true);
  await unchanged();
  await configure("1");
  expect((await preview()).ref).toEqual(first.ref);
  expect(await writer.apply(first.ref, consent)).toMatchObject({ status: "applied" });
  expect(await read("badge.ts")).toBe("updated");
  expect(await read("card.ts")).toBe("new");
  expect(await read("other.ts")).toBe("next");
  expect(await project.plan({ kind: "update" })).toMatchObject({ status: "unchanged" });
});
