import { execa } from "execa";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, it, expect, vi } from "vitest";
import { openProject, type ProjectPlan, type ProjectReference } from "@/config.js";
import { openWriter } from "@/write.js";
import { JOURNAL_NAME, LOCKFILE_NAME } from "@/domain/models/state.js";

const bin = path.resolve("bin/regpick.js");
let cwd: string;
const registry = "registry.json";
const component = (name: string, content: string, registryDependencies: string[] = []) => ({
  name,
  registryDependencies,
  files: [{ path: name + ".ts", target: name + ".ts", content }],
});
const write = (file: string, data: unknown) =>
  writeFile(path.join(cwd, file), typeof data === "string" ? data : JSON.stringify(data));
const read = (file: string) => readFile(path.join(cwd, file), "utf8");
const manifest = (...items: unknown[]) => write(registry, { items });
const request = { registry, components: ["card"] } as const;
const add = { kind: "add", ...request } as const;
const track = { kind: "track", ...request } as const;
const remove = { kind: "remove", components: request.components } as const;
const consent = { project: true, packages: "deny" } as const;
const apply = (ref: ProjectReference) =>
  openWriter({ cwd }).apply(JSON.parse(JSON.stringify(ref)), consent);
const json = async (...args: string[]) =>
  JSON.parse(
    (await execa(process.execPath, [bin, ...args, "--json"], { cwd, reject: false })).stdout,
  );
function isReady<T extends ProjectPlan>(plan: T): plan is Extract<T, { status: "ready" }> {
  return plan.status === "ready";
}
function ready<T extends ProjectPlan>(plan: T) {
  if (!isReady(plan)) throw new Error(JSON.stringify(plan));
  return plan;
}

beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), "regpick-lifecycle-"));
  vi.stubEnv("REGPICK_CACHE_DIR", path.join(cwd, "cache"));
  await manifest(component("card", "base"));
  return () => {
    vi.unstubAllEnvs();
    return rm(cwd, { recursive: true, force: true });
  };
});

it("round-trips approved add, update and removal references and agrees with CLI previews", async () => {
  const project = openProject({ cwd });
  const first = ready(await project.plan(add, { diff: true }));
  expect(first.view).toEqual(await json("add", registry, "card", "--diff"));
  expect(ready(await project.plan(add)).ref).toEqual(first.ref);
  expect(await readdir(cwd)).toEqual([registry]);
  expect(await apply(first.ref)).toMatchObject({ status: "applied", packages: "none" });
  expect(await read("card.ts")).toBe("base");
  expect(await apply(first.ref)).toEqual({ status: "stale" });
  await manifest(component("card", "next"));
  const update = ready(await project.plan({ kind: "update", ...request }));
  expect(await apply(update.ref)).toMatchObject({ status: "applied" });
  expect(await read("card.ts")).toBe("next");
  const removal = ready(await project.plan(remove));
  expect(removal.view).toEqual(await json("remove", "card", "--dry-run"));
  expect(await apply(removal.ref)).toMatchObject({ status: "applied", packages: "none" });
  expect(await readdir(cwd)).not.toContain("card.ts");
  expect(JSON.parse(await read(LOCKFILE_NAME)).components).toEqual({});
});

it("keeps local files unowned during partial addition and removal", async () => {
  const project = openProject({ cwd });
  const card = component("card", "incoming");
  card.files.push({ path: "part.ts", target: "part.ts", content: "part" });
  await manifest(card);
  await write("card.ts", "personal");
  const draft = await project.plan(add, { diff: true });
  if (draft.status !== "needs_decision") throw new Error(JSON.stringify(draft));
  expect(draft.questions[0].diff).toContain("-personal");
  const answer = { id: draft.questions[0].id, choice: "local" } as const;
  const agreed = ready(await project.resolve(draft, [answer]));
  expect(agreed.view.components[0].files.details[0].action).toBe("preserve");
  expect(await apply(agreed.ref)).toMatchObject({ status: "applied" });
  const record = JSON.parse(await read(LOCKFILE_NAME)).components.card;
  expect(record.skippedPaths).toEqual(["card.ts"]);
  expect(record.files.map((file: { path: string }) => file.path)).toEqual(["part.ts"]);
  const removal = ready(await project.plan(remove));
  expect(await apply(removal.ref)).toMatchObject({ status: "applied" });
  expect(await read("card.ts")).toBe("personal");
  expect(await readdir(cwd)).not.toContain("part.ts");
});

it("prunes an entirely rejected component and its package-only dependency", async () => {
  const project = openProject({ cwd });
  await write("card.ts", "mine");
  await manifest(component("card", "new", ["pkg"]), {
    name: "pkg",
    files: [],
    dependencies: ["zod"],
  });
  const draft = await project.plan(add);
  if (draft.status !== "needs_decision") throw new Error(JSON.stringify(draft));
  for (const choice of ["local", "skip-component"] as const) {
    const plan = await project.resolve(draft, [{ choice, id: draft.questions[0].id }]);
    expect(plan).toMatchObject({
      status: "unchanged",
      view: { components: [], packages: { dependencies: [] } },
    });
    expect(plan).not.toHaveProperty("ref");
  }
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});

it("invalidates both the add draft and its reference on a conflicting file edit", async () => {
  const project = openProject({ cwd });
  await write("card.ts", "personal");
  const draft = await project.plan(add);
  if (draft.status !== "needs_decision") throw new Error(JSON.stringify(draft));
  const answer = { id: draft.questions[0].id, choice: "registry" } as const;
  const reviewed = ready(await project.resolve(draft, [answer]));
  await write("card.ts", "other");
  expect(await project.resolve(draft, [answer])).toEqual({ status: "stale" });
  expect(await apply(reviewed.ref)).toEqual({ status: "stale" });
  expect(await read("card.ts")).toBe("other");
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});

it("verifies the package plan for an addition before creating source files", async () => {
  await manifest({ ...component("card", "new"), dependencies: ["zod"] });
  const plan = ready(await openProject({ cwd }).plan(add));
  expect(plan.execution.kind).toBe("install");
  expect(await apply(plan.ref)).toMatchObject({
    status: "error",
    error: { code: "ValidationError" },
  });
  expect(await readdir(cwd)).toEqual([registry]);
  await write("package.json", { dependencies: { zod: "^3.0.0" } });
  expect(await apply(plan.ref)).toEqual({ status: "stale" });
  expect(await readdir(cwd)).not.toContain("card.ts");
});

it("tracks verified originals without rewriting code, including portable bases", async () => {
  const project = openProject({ cwd });
  await write("card.ts", "personal");
  const blocked = await project.plan(track);
  expect(blocked).toMatchObject({ status: "blocked", view: { status: "unverified" } });
  expect(blocked).not.toHaveProperty("ref");
  await write("card.ts", "base");
  const plan = ready(await project.plan({ ...track, portable: true }));
  expect(plan.view).toEqual(await json("track", registry, "card", "--portable", "--dry-run"));
  expect(plan.execution.commands).toEqual([]);
  expect(await readdir(cwd)).not.toContain(".regpick");
  await write("card.ts", "mine");
  expect(await apply(plan.ref)).toEqual({ status: "stale" });
  await write("card.ts", "base");
  expect(await apply(plan.ref)).toMatchObject({ status: "applied", packages: "none" });
  expect(await read("card.ts")).toBe("base");
  expect(await readdir(path.join(cwd, ".regpick", "bases"))).not.toHaveLength(0);
  expect(await project.plan(track)).toMatchObject({
    status: "unchanged",
    view: { status: "already_tracked" },
  });
});

it("binds the resolved Git commit and the precise local edit to a tracking approval", async () => {
  const git = (...args: string[]) =>
    execa(
      "git",
      ["-c", "user.name=Regpick Test", "-c", "user.email=test@example.invalid", ...args],
      { cwd },
    );
  const project = openProject({ cwd });
  await write("card.ts", "base");
  await git("init", "-q");
  await git("add", "--", "card.ts");
  await git("commit", "-qm", "initial");
  const fromHead = { ...track, from: "HEAD" };
  await write("card.ts", "custom 1");
  const first = ready(await project.plan(fromHead));
  expect(ready(await project.plan(fromHead, { diff: true })).ref.planId).toBe(first.ref.planId);
  await git("commit", "--allow-empty", "-qm", "move HEAD");
  expect(await apply(first.ref)).toEqual({ status: "stale" });
  const second = ready(await project.plan(fromHead));
  await write("card.ts", "custom 2");
  expect(await apply(second.ref)).toEqual({ status: "stale" });
  const current = ready(await project.plan(fromHead));
  expect(await apply(current.ref)).toMatchObject({ status: "applied" });
  expect(await read("card.ts")).toBe("custom 2");
  expect(JSON.parse(await read(LOCKFILE_NAME)).components.card.trackedFrom).toBe(
    current.view.commit,
  );
});

it("checks keep and delete decisions on removal without loading unused project plugins", async () => {
  const project = openProject({ cwd });
  expect(await apply(ready(await project.plan(add)).ref)).toMatchObject({ status: "applied" });
  await write("regpick.config.mjs", 'throw new Error("should not be loaded")');
  const first = ready(await project.plan(remove));
  await write("card.ts", "edit");
  expect(await apply(first.ref)).toEqual({ status: "stale" });
  const second = ready(await project.plan(remove));
  expect(second.view.components[0].files[0].action).toBe("keep_modified");
  await write("card.ts", "edit 2");
  expect(await apply(second.ref)).toEqual({ status: "stale" });
  expect(await apply(ready(await project.plan(remove)).ref)).toMatchObject({ status: "applied" });
  expect(await read("card.ts")).toBe("edit 2");
});

it("requires explicit components, rejects inappropriate answers and leaves interrupted work alone", async () => {
  const project = openProject({ cwd });
  for (const bad of [
    { kind: "add", registry },
    { ...track, components: [] },
    { ...remove, components: [] },
    { ...remove, overwrite: true },
    { ...add, candidate: registry },
  ])
    expect(await project.plan(bad as never)).toMatchObject({
      status: "error",
      error: { code: "ValidationError" },
    });
  await write("card.ts", "base");
  const { ref } = ready(await project.plan(track));
  expect(await apply({ ...ref, answers: [{ id: "a".repeat(64), choice: "local" }] })).toMatchObject(
    { status: "error" },
  );
  await write(JOURNAL_NAME, "pending");
  expect(await apply(ref)).toEqual({ status: "recovery_required" });
  expect(await read(JOURNAL_NAME)).toBe("pending");
  expect(await readdir(cwd)).not.toContain(LOCKFILE_NAME);
});
