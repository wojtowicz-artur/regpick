import { execa } from "execa";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { readResult } from "../helpers/jsonResult.js";
import { LOCKFILE_NAME } from "@/domain/models/state.js";
import { summarizeUpdate } from "@/review.js";

it("keeps a JSX suggestion out of writes and all output without --diff", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "regpick-jsx-"));
  const file = path.join(cwd, "button.tsx");
  const bin = path.resolve("bin/regpick.js");
  const run = (...args: string[]) => execa(process.execPath, [bin, ...args], { cwd });
  const base =
    'export function Button(props: Props) {\n  return <button type="button" {...props} />;\n}\n';
  const local = base.replace("{...props}", 'className="px-5" {...props}');
  const manifest = (content: string) =>
    writeFile(
      path.join(cwd, "registry.json"),
      JSON.stringify({
        items: [{ name: "button", files: [{ path: "button.tsx", target: "button.tsx", content }] }],
      }),
    );
  try {
    await manifest(base);
    await run("add", "registry.json", "button", "--portable", "--yes");
    const lock = await readFile(path.join(cwd, LOCKFILE_NAME), "utf8");
    await writeFile(file, local);
    await manifest(base.replace("<button ", '<button data-slot="button" '));
    const args = ["update", "button", "--merge"];
    const summary = readResult((await run(...args, "--dry-run", "--json")).stdout);
    expect(summary.components[0].files.details[0]).toEqual({
      path: "button.tsx",
      action: "conflict",
      mergeIssue: "overlap",
    });
    const result = readResult((await run(...args, "--diff", "--json")).stdout);
    expect(result.planId).toBe(summary.planId);
    expect(result.components[0].files.details[0]).toMatchObject({
      action: "conflict",
      mergeIssue: "overlap",
      suggestion: {
        kind: "jsx_attributes",
        decision: "review_only",
        openingTag: '<button data-slot="button" type="button" className="px-5" {...props} />',
        warning: expect.stringContaining("override"),
      },
    });
    expect(summarizeUpdate(result)).toMatchObject({ outcome: "conflict", merges: 0, writes: 0 });
    expect((await run(...args, "--diff")).stdout).toContain("review only");
    await expect(run(...args, "--yes", "--expect-plan", result.planId)).rejects.toThrow(
      /overlapping edits/,
    );
    expect(await readFile(file, "utf8")).toBe(local);
    expect(await readFile(path.join(cwd, LOCKFILE_NAME), "utf8")).toBe(lock);
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
}, 15000);
