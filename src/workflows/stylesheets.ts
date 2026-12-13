import path from "node:path";
import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import { decodeUtf8 } from "@/core/text.js";
import type { Snapshot } from "@/domain/changeSet.js";
import type { CssVariableChange } from "@/domain/models/results.js";
import type { RegpickLockfile } from "@/domain/models/state.js";
import { cssKey, cssResources, decideCss } from "@/engine/css.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { stylesheet } from "@/integrations/stylesheet.js";
import { resolveTargets } from "./targets.js";

export type StylesheetPlan = {
  path: string;
  id: string;
  before: Snapshot;
  changes: CssVariableChange[];
  content?: string;
};

export function cssView(sheets: readonly StylesheetPlan[], diff = false) {
  const cssVariables = sheets.flatMap((sheet) =>
    sheet.changes.map(({ diff: patch, ...change }) =>
      diff && patch ? { ...change, diff: patch } : change,
    ),
  );
  return cssVariables.length ? { cssVariables } : {};
}

export const stylesheetWrites = (sheets: readonly StylesheetPlan[]) =>
  sheets.flatMap(({ id, content }) => (content === undefined ? [] : [{ id, content }]));

export const stylesheetInputs = (sheets: readonly StylesheetPlan[]) =>
  sheets.map(({ path, before, content }) => ({
    path,
    before,
    after: content === undefined ? before.hash : computeHash(content),
  }));

export const planStylesheets = (
  cwd: string,
  previous: RegpickLockfile,
  proposed: RegpickLockfile,
) =>
  Effect.gen(function* () {
    const groups = yield* Effect.try({
      try: () => cssResources(previous, proposed),
      catch: (cause) =>
        cause instanceof ValidationError
          ? cause
          : new ValidationError({ message: "Invalid cssVars claims." }),
    });
    const sheets: StylesheetPlan[] = [];
    if (!groups.size) return { next: proposed, sheets };
    const fs = yield* FileSystemPort;
    const { root, destinations } = yield* resolveTargets(
      cwd,
      [...groups.keys()],
      Effect.succeed(false),
    );
    const ownership = new Map<string, boolean>();
    for (const { id: relative, resolved, exists } of destinations) {
      if (!exists || resolved !== path.resolve(root, relative))
        return yield* new ValidationError({
          message: "cssVars requires an existing project stylesheet without symlinks: " + relative,
        });
      const bytes = yield* fs.readFile(resolved);
      const plan = yield* Effect.try({
        try: () => {
          const text = decodeUtf8(bytes);
          const editor = stylesheet(relative, text);
          const changes: CssVariableChange[] = [];
          for (const resource of groups.get(relative)!) {
            const target = editor.lookup(resource.selector, resource.name);
            const { change, managed, write } = decideCss(resource, target.local);
            ownership.set(cssKey(resource), managed);
            changes.push(change);
            if (write !== undefined) target.write(write);
          }
          const content = editor.render();
          return {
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
                message: "Cannot parse UTF-8 stylesheet for cssVars: " + relative,
              }),
      });
      sheets.push(plan);
    }
    // Preserve the immutable pre-image used for replay, recovery and lock checks.
    const next = { ...proposed, components: { ...proposed.components } };
    for (const [owner, record] of Object.entries(proposed.components)) {
      const current = record.cssVariables;
      if (!current?.length) continue;
      const cssVariables = current.map((v) => {
        const managed = ownership.get(cssKey(v)) ?? v.managed;
        return managed === v.managed ? v : { ...v, managed };
      });
      // installedGraph uses record identity to delimit the selected update.
      if (cssVariables.some((v, i) => v !== current[i]))
        next.components[owner] = { ...record, cssVariables };
    }
    return { next, sheets };
  });
