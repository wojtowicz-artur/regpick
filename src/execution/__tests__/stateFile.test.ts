import { Effect } from "effect";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { JOURNAL_NAME, LOCKFILE_NAME, type JournalEntry } from "@/domain/models/state.js";
import { JournalService } from "../journal/service.js";
import { LockfileService } from "../lockfile/service.js";

describe("installation state files", () => {
  let cwd: string;
  beforeEach(async () => {
    cwd = await mkdtemp(path.join(tmpdir(), "regpick-state-"));
    return () => rm(cwd, { force: true, recursive: true });
  });

  it("only starts empty when no state exists", async () => {
    expect(await Effect.runPromise(JournalService.read(cwd))).toBeNull();
    expect(await Effect.runPromise(LockfileService.read(cwd))).toEqual({
      lockfileVersion: 2,
      components: {},
    });
    await Effect.runPromise(JournalService.clear(cwd));
    expect(await readdir(cwd)).toEqual([]);
  });

  it("normalizes compatible older files without dropping custom component metadata", async () => {
    const file = path.join(cwd, LOCKFILE_NAME);
    const components = {
      button: {
        installedAt: "2025-01-02",
        files: [{ path: "button.ts" }],
        custom: "retained",
      },
    };
    await writeFile(file, JSON.stringify({ lockfileVersion: 1, components }));
    const current = await Effect.runPromise(LockfileService.read(cwd));
    expect(current).toEqual({ lockfileVersion: 2, components });
    await Effect.runPromise(LockfileService.write(cwd, current));
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual(current);
    expect(await readdir(cwd)).toEqual([LOCKFILE_NAME]);
  });

  it("checks known fields even when a lockfile has extensions", async () => {
    const file = path.join(cwd, LOCKFILE_NAME);
    const invalid = JSON.stringify({
      lockfileVersion: 3,
      custom: "retained",
      components: {
        button: {
          installedAt: "2025-01-02",
          files: [{ path: "button.ts", hash: 123, extension: true }],
        },
      },
    });
    await writeFile(file, invalid);
    await expect(Effect.runPromise(LockfileService.read(cwd))).rejects.toThrow(/Cannot read/);
    expect(await readFile(file, "utf8")).toBe(invalid);
  });

  it("keeps the existing journal if updating a different operation", async () => {
    const entry: JournalEntry = {
      id: "original",
      command: "add",
      status: "pending",
      currentStep: "write_journal",
      lastCompletedStep: "transform_files",
      plannedFiles: [],
      lockfilePath: path.join(cwd, LOCKFILE_NAME),
    };
    await Effect.runPromise(JournalService.write(entry, cwd));
    await expect(
      Effect.runPromise(JournalService.updateStep("other", "commit_files", cwd)),
    ).rejects.toThrow(/Journal ID mismatch/);
    expect(await Effect.runPromise(JournalService.read(cwd))).toEqual(entry);
  });

  it("cleans up failed replacements and reports failed journal removal", async () => {
    await mkdir(path.join(cwd, LOCKFILE_NAME));
    await expect(
      Effect.runPromise(LockfileService.write(cwd, { lockfileVersion: 2, components: {} })),
    ).rejects.toThrow(/Failed to write/);
    expect(await readdir(cwd)).toEqual([LOCKFILE_NAME]);
    await mkdir(path.join(cwd, JOURNAL_NAME));
    await expect(Effect.runPromise(JournalService.clear(cwd))).rejects.toThrow(/Failed to clear/);
    await expect(Effect.runPromise(JournalService.read(cwd))).rejects.toThrow(/Cannot read/);
  });
});
