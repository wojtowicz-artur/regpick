import { Effect } from "effect";
import { expect, it } from "vitest";
import { PromptPort } from "../../prompt/port.js";
import { nonInteractive } from "../../prompt/nonInteractive.js";
import { needsMenu, start } from "../start.js";
import { parseCliArgs } from "../parser.js";

function choose(inputs: string[], files: string[] = []) {
  const next = () => Effect.succeed(inputs.shift()!);
  return Effect.runPromise(
    start(undefined, (file) => files.includes(file)).pipe(
      Effect.provideService(PromptPort, {
        ...nonInteractive,
        interactive: true,
        select: next,
        text: next,
      }),
    ),
  );
}

it("only starts for bare interactive commands outside CI", () => {
  for (const args of [[], ["add"], ["track"]]) {
    expect(needsMenu(args, true, undefined)).toBe(true);
    expect(needsMenu(args, false, undefined)).toBe(false);
    expect(needsMenu(args, true, "true")).toBe(false);
  }
  for (const arg of ["--json", "--help", "./registry.json", "--yes"])
    expect(needsMenu(["add", arg], true, undefined)).toBe(false);
});

it("keeps registry input separate from approval flags", async () => {
  const args = await choose(["add", "local", "--yes", "preview"]);
  expect(parseCliArgs(args)).toMatchObject({
    command: "add",
    source: "--yes",
    flags: { dryRun: true, yes: undefined },
  });
});

it("explains missing shadcn setup before requesting a component", async () => {
  expect(await choose(["add", "shadcn"])).toEqual(["help", "start"]);
  expect(await choose(["add", "shadcn", "button", "save"], ["components.json"])).toEqual([
    "add",
    "--save-base",
    "--",
    "@shadcn/button",
  ]);
});

it("keeps tracking and updates read only", async () => {
  for (const args of [
    await choose(["track", "catalog", "button card"], ["registry.json"]),
    await choose(["preview-update"], ["regpick.lock.json"]),
  ])
    expect(parseCliArgs(args)?.flags).toMatchObject({ dryRun: true });
});

it("cancels without dispatching a command", async () => {
  await expect(
    Effect.runPromise(start(undefined).pipe(Effect.provideService(PromptPort, nonInteractive))),
  ).rejects.toThrow();
});

it("offers portable storage and an explicit private opt-out", async () => {
  for (const [mode, flag] of [
    ["portable", "--portable"],
    ["install", "--no-save-base"],
  ]) {
    expect(await choose(["add", "catalog", mode], ["registry.json"])).toEqual([
      "add",
      flag,
      "--",
      "./registry.json",
    ]);
  }
});

it("keeps automatic caching out of CI and rejects ambiguous options", () => {
  const args = ["add", "ui", "button"];
  expect(parseCliArgs(args, true, "true")?.flags).not.toHaveProperty("autoBase");
  for (const flag of ["--portable", "--save-base"])
    expect(() => parseCliArgs([...args, flag, "--no-save-base"])).toThrow(/Choose/);
  expect(() => parseCliArgs(["cache", "list", "--http-only"])).toThrow(/cache clean/);
});

it("offers local discovery only in the interactive tracking path", async () => {
  expect(await choose(["track", "scan"], ["components.json"])).toEqual(["track"]);
  for (const flag of ["--json", "--yes", "--dry-run", "@shadcn/button"])
    expect(needsMenu(["track", flag], true, undefined)).toBe(false);
});

it("guides only bare terminal updates and the matching menu entry", async () => {
  const args = await choose(["update"], ["regpick.lock.json"]);
  expect(args).toEqual(["update"]);
  expect(parseCliArgs(args, true, "false")?.flags).toMatchObject({
    guidedUpdate: true,
    merge: true,
  });
  for (const flags of [
    parseCliArgs(args, false, "false")?.flags,
    parseCliArgs(args, true, "true")?.flags,
    ...["card", "--merge", "--yes", "--all", "--diff"].map(
      (arg) => parseCliArgs(["update", arg], true, "false")?.flags,
    ),
  ])
    expect(flags).not.toHaveProperty("guidedUpdate");
});

it("keeps menu source input separate from write approval", async () => {
  const args = await choose(["settings", "add", "ui", "--yes"]);
  expect(parseCliArgs(args)).toMatchObject({
    command: "registry",
    operation: "add",
    key: "ui",
    value: "--yes",
    flags: { yes: undefined },
  });
  expect(await choose(["settings", "edit", "install.overwritePolicy", "unset"])).toEqual([
    "config",
    "unset",
    "install.overwritePolicy",
  ]);
});

it.each([
  "registry add ui",
  "registry set",
  "registry remove ui extra",
  "registry get ui --yes",
  "config add ui path",
  "config set x",
  "config unset x extra",
  "config show --dry-run",
])("rejects malformed settings command %s", (args) => {
  expect(() => parseCliArgs(args.split(" "))).toThrow(/Invalid/);
});

it("opens the creator through the menu and avoids prompting in CI", async () => {
  expect(await choose(["create"])).toEqual(["create"]);
  expect(parseCliArgs(["create"], true, "false")).toMatchObject({
    command: "create",
    flags: { guided: true },
  });
  expect(() => parseCliArgs(["create"], true, "true")).toThrow(/help create/);
  for (const args of [
    "create registry x --type source",
    "create plugin x --type unknown",
    "create registry a b",
    "create other x",
    "create plugin x --force",
  ])
    expect(() => parseCliArgs(args.split(" "))).toThrow();
});
