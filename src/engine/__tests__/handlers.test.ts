import { expect, it } from "vitest";
import { ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import type { FileCandidate, FileChange } from "@/domain/changeSet.js";
import { packageContext } from "@/domain/dependencies.js";
import type { CssVariable, RegpickLockfile } from "@/domain/models/state.js";
import { cssKey, indexResources } from "@/domain/resources.js";
import { reconcileMembers } from "../members.js";
import { resourceHandlers } from "../handlers.js";
import { planFileRemoval, planFileResources } from "../resourcePlan.js";

const state = (components: RegpickLockfile["components"]): RegpickLockfile => ({
  lockfileVersion: 4,
  components,
});
const variable: CssVariable = {
  path: "theme.css",
  selector: ":root",
  name: "--gap",
  value: "1rem",
  managed: false,
};
const path = "src/card.ts";
const file: FileChange = {
  path,
  id: "/app/" + path,
  content: "upstream",
  hash: computeHash("upstream"),
  action: "merge",
  mergedContent: "upstream + local",
  before: { resolved: "/app/" + path, hash: computeHash("local") },
};
const candidate: FileCandidate = { operation: "install", owner: "card#2", file };
const card = {
  installedAt: "",
  files: [{ path, hash: file.hash }],
  name: "card",
  dependencies: ["kit@^2"],
  cssVariables: [variable],
};
const empty = state({});
const installed = state({ "card#2": card });
const added = indexResources(empty, installed);
const removed = indexResources(installed, empty);

it("uses the reviewed merge bytes while keeping the upstream hash and exact owner", () => {
  const mutations = planFileResources(added.files, [candidate]);
  expect(mutations).toEqual(new Map([[file, { id: file.id, content: "upstream + local" }]]));
  expect(added.files.get(path)!.next[0].file.hash).toBe(computeHash("upstream"));
  for (const invalid of [
    { ...candidate, owner: "card" },
    { ...candidate, file: { ...file, hash: computeHash("different") } },
  ])
    expect(planFileResources(added.files, [invalid])).toBeInstanceOf(ValidationError);
  const transfer = indexResources(state({ card }), installed);
  expect(planFileResources(transfer.files, [candidate])).toBeInstanceOf(ValidationError);
});

it("does not turn a detached path, skipped file, sync or pending conflict into a write", () => {
  expect(planFileResources(removed.files, [])).toEqual(new Map());
  for (const action of ["preserve", "sync", "conflict"] as const) {
    const change = { ...candidate, file: { ...file, action } };
    expect(planFileResources(added.files, [change])).toEqual(new Map());
    if (action === "preserve") expect(planFileResources(new Map(), [change])).toEqual(new Map());
  }
  expect(planFileResources(new Map(), [candidate])).toBeInstanceOf(ValidationError);
});

it("requires a matching previous owner, no next owner and intact contents for deletion", () => {
  const remove = (current: string | null | undefined) =>
    planFileRemoval(removed.files, path, candidate.owner, current);
  expect(remove(file.hash)).toEqual({ action: "delete", before: file.hash });
  expect(remove(null)).toEqual({ action: "missing" });
  expect(remove(undefined)).toEqual({ action: "keep_unknown" });
  expect(remove(file.before.hash)).toEqual({ action: "keep_modified" });
  expect(planFileRemoval(removed.files, path, "card", file.hash)).toBeInstanceOf(ValidationError);
  expect(planFileRemoval(added.files, path, candidate.owner, file.hash)).toBeInstanceOf(
    ValidationError,
  );
  const retained = indexResources(installed, installed);
  expect(planFileRemoval(retained.files, path, candidate.owner, file.hash)).toBeInstanceOf(
    ValidationError,
  );
});

it("reconciles CSS ownership without mutating retained component records", () => {
  const other = { installedAt: "", files: [], cssVariables: [{ ...variable, name: "--other" }] };
  const proposal = state({ ...installed.components, other });
  const resource = added.variables.get(cssKey(variable))!;
  const create = resourceHandlers["css-variable"](resource, undefined);
  expect(create).toMatchObject({ managed: true, content: "--gap: 1rem;" });
  const local = { value: "1rem", raw: "--gap: 1rem;", important: false };
  const existing = resourceHandlers["css-variable"](resource, local);
  expect(existing).toMatchObject({ managed: false, action: "keep_existing" });
  expect(resourceHandlers["css-variable"](resource, { ...local, important: true })).toBeInstanceOf(
    ValidationError,
  );
  const next = reconcileMembers(proposal, new Map([[cssKey(variable), true]]));
  expect(next.components.other).toBe(other);
  expect(next.components["card#2"].cssVariables![0].managed).toBe(true);
  expect(proposal.components["card#2"].cssVariables![0].managed).toBe(false);
});

it("distinguishes checking a package from requesting installation and never infers uninstall", () => {
  const pkg = added.packages.get("kit")!;
  const all = packageContext(new Map());
  expect(resourceHandlers.package(pkg, all)).toEqual({
    action: "install",
    section: "dependencies",
    spec: "kit@^2",
  });
  const checkOnly = { check: [card], install: [] };
  expect(resourceHandlers.package(pkg, packageContext(new Map(), checkOnly))).toEqual({
    action: "keep",
  });
  expect(
    resourceHandlers.package(pkg, packageContext(new Map([["kit", "^1"]]), checkOnly)),
  ).toMatchObject({
    action: "issue",
    issue: { package: "kit", reason: "incompatible" },
  });
  expect(resourceHandlers.package(removed.packages.get("kit")!, all)).toEqual({ action: "keep" });
});

it("distinguishes JSON null from deletion and preserves matching pre-existing properties", () => {
  const property = { path: "tokens.json", pointer: "/radius", value: null, managed: true };
  const empty = state({});
  const installed = {
    ...state({ button: { installedAt: "", files: [], jsonProperties: [property] } }),
    lockfileVersion: 5 as const,
  };
  const add = indexResources(empty, installed).properties.values().next().value!;
  const remove = indexResources(installed, empty).properties.values().next().value!;
  const decide = resourceHandlers["json-property"];
  const local = { raw: "null", value: null };
  expect(decide(add, undefined)).toMatchObject({
    managed: true,
    content: "null",
    action: "create",
  });
  expect(decide(add, local)).toMatchObject({ managed: false, action: "keep_existing" });
  expect(decide(remove, local)).toMatchObject({
    managed: false,
    action: "delete",
  });
  expect(decide(remove, { raw: "0", value: 0 })).toMatchObject({
    managed: false,
    action: "keep_modified",
  });
});

it("never authorizes two writes for one physical target", () => {
  expect(
    planFileResources(added.files, [candidate, { ...candidate, file: { ...file } }]),
  ).toMatchObject({
    message: expect.stringContaining("Duplicate write"),
  });
});
