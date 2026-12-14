import { describe, expect, it } from "vitest";
import { computeHash } from "@/core/hash.js";
import { ValidationError } from "@/core/errors.js";
import { packageContext } from "@/domain/dependencies.js";
import type { ComponentLockItem, RegpickLockfile } from "@/domain/models/state.js";
import { indexResources, type Resource, type ResourceIndex } from "@/domain/resources.js";
import { resourceHandlers } from "../handlers.js";

const owner = "button#2";
const file = {
  path: "button.ts",
  id: "/app/button.ts",
  content: "original",
  hash: computeHash("original"),
};
const item: ComponentLockItem = {
  name: "button",
  installedAt: "",
  files: [{ path: file.path, hash: file.hash }],
  cssVariables: [{ path: "ui.css", selector: ":root", name: "--gap", value: "8px", managed: true }],
  jsonProperties: [{ path: "tokens.json", pointer: "/gap", value: 8, managed: true }],
  dependencies: ["tokens@^2"],
};
const state = (components: RegpickLockfile["components"]): RegpickLockfile => ({
  lockfileVersion: 5,
  components,
});
const empty = state({});
const installed = state({ [owner]: item });
const another = state({ button: { ...item } });
const proposal = state({
  [owner]: {
    ...item,
    cssVariables: item.cssVariables?.map((v) => ({ ...v, managed: false })),
    jsonProperties: item.jsonProperties?.map((v) => ({ ...v, managed: false })),
  },
});

// The same ownership transitions have different legal outcomes. In particular
// a remaining owner blocks a file transfer, can share a document member and
// can still require an absent package.
const incoming = { ...file, content: "updated", hash: computeHash("updated") };
const update = indexResources(
  installed,
  state({
    [owner]: {
      ...item,
      files: [{ path: file.path, hash: incoming.hash }],
      cssVariables: item.cssVariables?.map((v) => ({ ...v, value: "12px" })),
      jsonProperties: item.jsonProperties?.map((v) => ({ ...v, value: 12 })),
      dependencies: ["tokens@^3"],
    },
  }),
);
const transitions = {
  update,
  conflictingUpdate: update,
  add: indexResources(empty, proposal),
  unchanged: indexResources(installed, installed),
  release: indexResources(installed, empty),
  editedRelease: indexResources(installed, empty),
  otherOwner: indexResources(installed, another),
};

type Transition = keyof typeof transitions;
function contract<R extends Resource, E, D extends { action: string }>(
  decide: (resource: R, evidence: E) => D | ValidationError,
  select: (index: ResourceIndex) => NoInfer<R>,
  cases: NoInfer<Record<Transition, readonly [E, D["action"] | "invalid"]>>,
) {
  return (name: string) => {
    describe(name, () => {
      for (const transition of Object.keys(transitions) as Transition[]) {
        it(transition + " is deterministic and leaves both inputs untouched", () => {
          const resource = select(transitions[transition]);
          expect(resource.kind).toBe(name);
          const [evidence, expected] = cases[transition];
          const original = structuredClone({ resource, evidence });
          const decision = decide(resource, evidence);
          expect({ resource, evidence }).toStrictEqual(original);
          const replay = decide(original.resource, original.evidence);
          if (decision instanceof ValidationError) {
            expect(expected).toBe("invalid");
            expect(replay).toBeInstanceOf(ValidationError);
            expect(replay).toMatchObject({ message: decision.message });
          } else {
            expect(decision.action).toBe(expected);
            expect(replay).toStrictEqual(decision);
          }
        });
      }
    });
  };
}
const sameFile = { operation: "remove", owner, localHash: file.hash } as const;
const css = { value: "8px", raw: "--gap: 8px;", important: false };
const json = { value: 8, raw: "8" };
const missing = packageContext(new Map());
const declared = packageContext(new Map([["tokens", "^2"]]));
// Extending the union requires a contract fixture and a mixed-project input.
const suites = {
  file: contract(resourceHandlers.file, (index) => index.files.get(file.path)!, {
    add: [
      {
        operation: "install",
        owner,
        file: { ...file, action: "create", before: { resolved: file.id, hash: null } },
      },
      "write",
    ],
    unchanged: [
      {
        operation: "install",
        owner,
        file: { ...file, action: "preserve", before: { resolved: file.id, hash: file.hash } },
      },
      "preserve",
    ],
    update: [
      {
        operation: "install",
        owner,
        file: { ...incoming, action: "replace", before: { resolved: file.id, hash: file.hash } },
      },
      "write",
    ],
    conflictingUpdate: [
      {
        operation: "install",
        owner,
        file: {
          ...incoming,
          action: "conflict",
          before: { resolved: file.id, hash: computeHash("local") },
        },
      },
      "preserve",
    ],
    release: [sameFile, "delete"],
    editedRelease: [{ ...sameFile, localHash: computeHash("local") }, "keep_modified"],
    otherOwner: [sameFile, "invalid"],
  }),
  "css-variable": contract(
    resourceHandlers["css-variable"],
    (index) => index.variables.values().next().value!,
    {
      add: [undefined, "create"],
      unchanged: [css, "preserve"],
      update: [css, "replace"],
      conflictingUpdate: [{ ...css, raw: "--gap: 9px;", value: "9px" }, "invalid"],
      release: [css, "delete"],
      editedRelease: [{ ...css, raw: "--gap:8px;" }, "keep_modified"],
      otherOwner: [css, "share"],
    },
  ),
  "json-property": contract(
    resourceHandlers["json-property"],
    (index) => index.properties.values().next().value!,
    {
      add: [undefined, "create"],
      unchanged: [json, "preserve"],
      update: [json, "replace"],
      conflictingUpdate: [{ raw: "9", value: 9 }, "invalid"],
      release: [json, "delete"],
      editedRelease: [{ ...json, raw: "8.0" }, "keep_modified"],
      otherOwner: [json, "share"],
    },
  ),
  package: contract(resourceHandlers.package, (index) => index.packages.get("tokens")!, {
    add: [missing, "install"],
    unchanged: [declared, "keep"],
    update: [missing, "install"],
    conflictingUpdate: [declared, "issue"],
    release: [declared, "keep"],
    editedRelease: [packageContext(new Map([["tokens", "^3"]])), "keep"],
    otherOwner: [missing, "install"],
  }),
} satisfies Record<Resource["kind"], (name: string) => void>;
for (const [kind, suite] of Object.entries(suites)) suite(kind);
