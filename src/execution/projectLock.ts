import { Effect } from "effect";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import path from "node:path";
import { FileSystemError } from "@/core/errors.js";
import { PROJECT_LOCK } from "@/domain/models/state.js";
import { isMissing } from "@/interfaces/fs/files.js";

const host = Buffer.from(hostname()).toString("hex");

function abandoned(owner: string) {
  const match = /^(\w+)-(\d+)-[a-f0-9-]{36}$/.exec(owner);
  if (!match || match[1] !== host) return false;
  try {
    process.kill(Number(match[2]), 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

// Never recursively remove a lock. Another writer may already have acquired
// it, in which case its unique marker prevents rmdir from succeeding.
async function release(directory: string, marker: string) {
  try {
    await unlink(path.join(directory, marker));
    await rmdir(directory);
  } catch (error) {
    if (!isMissing(error) && (error as NodeJS.ErrnoException).code !== "ENOTEMPTY") throw error;
  }
}

async function acquire(cwd: string) {
  const lock = path.join(cwd, PROJECT_LOCK);
  const marker = `${host}-${process.pid}-${randomUUID()}`;
  const candidate = `${lock}-${marker}`;
  await mkdir(candidate, { mode: 0o700 });
  try {
    await writeFile(path.join(candidate, marker), "", { flag: "wx" });
    // Publishing a non-empty directory makes ownership visible atomically.
    try {
      await rename(candidate, lock);
    } catch (cause) {
      if (!(await lstat(lock)).isDirectory()) throw cause;
      const owners = await readdir(lock);
      if (owners.length === 1 && abandoned(owners[0])) await release(lock, owners[0]);
      else if (owners.length)
        throw new Error("Another regpick operation is active. Retry when it finishes.");
      await rename(candidate, lock);
    }
    return () => release(lock, marker);
  } catch (cause) {
    await release(candidate, marker);
    throw cause;
  }
}

export function withProjectLock<A, E, R>(cwd: string, operation: Effect.Effect<A, E, R>) {
  return Effect.acquireUseRelease(
    Effect.tryPromise({
      try: () => acquire(cwd),
      catch: (cause) =>
        new FileSystemError({ message: `Cannot lock project ${cwd}: ${String(cause)}`, cause }),
    }),
    () => operation,
    (unlock) => Effect.promise(unlock),
  );
}
