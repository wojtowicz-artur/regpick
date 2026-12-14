import path from "node:path";
import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import { decodeUtf8 } from "@/core/text.js";
import type { CssVariableChange, JsonPropertyChange } from "@/domain/models/results.js";
import {
  cssKey,
  propertyKey,
  type PropertyResource,
  type VariableResource,
  type ResourceIndex,
} from "@/domain/resources.js";
import type { DocumentConflict } from "@/sdk/project.js";
import type { LocalDeclaration } from "@/engine/css.js";
import type { LocalProperty } from "@/engine/jsonProperties.js";
import type { DocumentTarget } from "@/engine/executionPlan.js";
import { groupMembers, type MemberDecision } from "@/engine/members.js";
import { resourceHandlers } from "@/engine/handlers.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { stylesheet } from "@/integrations/stylesheet.js";
import { jsonDocument } from "@/integrations/jsonDocument.js";
import { resolveTargets } from "./targets.js";

type Change = CssVariableChange | JsonPropertyChange;
export type DocumentPlan = DocumentTarget & { changes: Change[] };

export function documentView(documents: readonly DocumentPlan[], diff = false) {
  const cssVariables: CssVariableChange[] = [];
  const jsonProperties: JsonPropertyChange[] = [];
  for (const doc of documents)
    for (const { diff: patch, ...change } of doc.changes) {
      const visible = diff && patch ? { ...change, diff: patch } : change;
      if ("pointer" in visible) jsonProperties.push(visible);
      else cssVariables.push(visible);
    }
  return {
    ...(cssVariables.length && { cssVariables }),
    ...(jsonProperties.length && { jsonProperties }),
  };
}

type Group =
  | { resource: "stylesheet"; members: VariableResource[] }
  | { resource: "json"; members: PropertyResource[] };

type Member = VariableResource | PropertyResource;
type Local = LocalDeclaration | LocalProperty | undefined;

function documentConflict(member: Member, local: Local, disagreement: boolean): DocumentConflict {
  const { kind, path } = member;
  const owners = member.next.map((claim) => claim.owner).sort();
  const previous = member.previous[0];
  const managed =
    previous && ("variable" in previous ? previous.variable : previous.property).managed;
  const reason = disagreement
    ? "differing_requirements"
    : !local
      ? "missing"
      : managed
        ? "modified"
        : "local_value";
  if (kind === "json-property") return { kind, path, owners, pointer: member.pointer, reason };
  const declaration = local && "important" in local ? local : undefined;
  return {
    kind,
    path,
    owners,
    selector: member.selector,
    name: member.name,
    reason: !disagreement && declaration?.important ? "important" : reason,
    ...(declaration?.position && {
      position: { line: declaration.position.line, column: declaration.position.column },
    }),
  };
}

type Inspection = { conflicts: DocumentConflict[]; disagreements: Set<Member> };

function editDocument(
  group: Group,
  relative: string,
  text: string,
  ownership: Map<string, boolean>,
  inspection?: Inspection,
) {
  // Bind each handler to its own parser and identity. The host owns the
  // editing loop and only mutates a member on an explicit handler decision.
  function applyMembers<R extends Member, Evidence extends Local>(
    members: readonly R[],
    key: (member: R) => string,
    lookup: (member: R) => { local: Evidence; set: (raw: string) => void; remove: () => void },
    decide: (member: R, local: Evidence) => MemberDecision | ValidationError,
  ) {
    return members.flatMap<Change>((member) => {
      const target = lookup(member);
      const disagreement = inspection?.disagreements.has(member);
      const decision = decide(member, target.local);
      if (inspection && (disagreement || decision instanceof ValidationError)) {
        inspection.conflicts.push(documentConflict(member, target.local, !!disagreement));
        return [];
      }
      if (decision instanceof ValidationError) throw decision;
      ownership.set(key(member), decision.managed);
      if (decision.action === "delete") target.remove();
      else if (decision.action === "create" || decision.action === "replace")
        target.set(decision.content);
      // Only public review fields leave the host. Never spread an engine
      // decision into a result: it can carry the full serialized value.
      const change = {
        path: member.path,
        action: decision.action,
        owners: decision.owners,
        ...("diff" in decision && { diff: decision.diff }),
      };
      return member.kind === "json-property"
        ? { ...change, pointer: member.pointer }
        : { ...change, selector: member.selector, name: member.name };
    });
  }
  if (group.resource === "stylesheet") {
    const editor = stylesheet(relative, text);
    const changes = applyMembers(
      group.members,
      cssKey,
      (member) => editor.lookup(member.selector, member.name),
      resourceHandlers["css-variable"],
    );
    return { changes, content: editor.render() };
  }
  const editor = jsonDocument(relative, text);
  const changes = applyMembers(
    group.members,
    propertyKey,
    (member) => editor.lookup(member.pointer),
    resourceHandlers["json-property"],
  );
  return { changes, content: editor.render() };
}

const scanDocuments = (cwd: string, index: ResourceIndex, inspection?: Inspection) =>
  Effect.gen(function* () {
    const groups = yield* Effect.try({
      try: () => {
        const groups = new Map<string, Group>();
        const record = inspection
          ? (member: Member) => inspection.disagreements.add(member)
          : undefined;
        for (const [path, members] of groupMembers(index.variables.values(), record))
          groups.set(path, { resource: "stylesheet", members });
        for (const [path, members] of groupMembers(index.properties.values(), record))
          groups.set(path, { resource: "json", members });
        return groups;
      },
      catch: (cause) =>
        cause instanceof ValidationError
          ? cause
          : new ValidationError({ message: "Invalid document claims." }),
    });
    const documents: DocumentPlan[] = [];
    const ownership = new Map<string, boolean>();
    if (!groups.size) return { ownership, documents };
    const fs = yield* FileSystemPort;
    const { root, destinations } = yield* resolveTargets(
      cwd,
      [...groups.keys()],
      Effect.succeed(false),
    );
    for (const { id: relative, resolved, exists } of destinations) {
      const group = groups.get(relative)!;
      const label =
        group.resource === "stylesheet"
          ? "cssVars requires an existing project stylesheet"
          : "jsonProperties requires an existing project JSON file";
      if (!exists || resolved !== path.resolve(root, relative))
        return yield* new ValidationError({ message: label + " without symlinks: " + relative });
      const bytes = yield* fs.readFile(resolved);
      const plan = yield* Effect.try({
        try: () => {
          const text = decodeUtf8(bytes);
          const { changes, content } = editDocument(group, relative, text, ownership, inspection);
          return {
            resource: group.resource,
            id: path.resolve(cwd, relative),
            path: relative,
            before: { resolved, hash: computeHash(bytes) },
            changes,
            ...(content !== text && { content }),
          };
        },
        catch: (cause) =>
          cause instanceof ValidationError
            ? cause
            : new ValidationError({
                message:
                  "Cannot parse UTF-8 " +
                  (group.resource === "stylesheet" ? "stylesheet for cssVars" : "JSON document") +
                  ": " +
                  relative,
              }),
      });
      documents.push(plan);
    }
    return { ownership, documents };
  });

// Inspection can continue after a blocked member. Its partial edits and
// ownership decisions never leave this module or enter an execution plan.
export const planDocuments = (cwd: string, index: ResourceIndex) => scanDocuments(cwd, index);

export const reviewDocuments = (cwd: string, index: ResourceIndex) =>
  Effect.gen(function* () {
    const conflicts: DocumentConflict[] = [];
    yield* scanDocuments(cwd, index, { conflicts, disagreements: new Set() });
    return conflicts;
  });
