import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  access,
  link,
  lstat,
  open,
  readFile,
  realpath,
  rename,
  rm,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import { computeHash } from "@/core/hash.js";

export const isMissing = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

export async function statIfPresent(file: string) {
  try {
    return await lstat(file);
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

// Resolve symlinks in existing parents even when several output directories are missing.
export async function inspectPath(file: string) {
  const absolute = path.resolve(file);
  let ancestor = absolute;
  let info = await statIfPresent(ancestor);
  while (!info) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) throw new Error(`Cannot resolve ${file}`);
    ancestor = parent;
    info = await statIfPresent(ancestor);
  }
  const real = await realpath(ancestor);
  const resolved =
    ancestor === absolute ? real : path.resolve(real, path.relative(ancestor, absolute));
  return {
    resolved,
    exists: ancestor === absolute,
    regular: info.isFile(),
    mode: info.mode & 0o777,
  };
}

// A crash can land between link() and removal of the temporary name. Derive
// that one name from the operation without trusting journal text as a path.
function linkedTemp(file: string, journalId: string) {
  const key = computeHash(JSON.stringify([journalId, path.basename(file)]));
  return path.join(path.dirname(file), `.regpick-${key}.tmp`);
}

export async function discardLinkedTemp(file: string, journalId: string) {
  const temp = linkedTemp(file, journalId);
  try {
    const alias = await lstat(temp, { bigint: true });
    if (!alias.isFile() || alias.nlink < 2n || !alias.ino) return;
    const target = await lstat(file, { bigint: true });
    if (target.isFile() && target.ino === alias.ino && target.dev === alias.dev) await unlink(temp);
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
}

export async function writeAtomic(
  file: string,
  content: string | Uint8Array,
  options: { mode?: number; journalId?: string } & (
    | { expectedHash: string | null }
    | { replace: true }
  ),
) {
  const previous = await statIfPresent(file);
  // Only the disposable cache replaces without an approved snapshot.
  const expected = "expectedHash" in options ? options.expectedHash : undefined;
  const exclusive = expected === null;
  if (previous) {
    if (exclusive) throw new Error(`File already exists: ${file}`);
    if (!previous.isFile()) throw new Error(`Expected a regular file: ${file}`);
    await access(file, constants.W_OK);
  }
  // Creating the temporary file in the same directory keeps rename on one filesystem.
  const randomTemp = () => path.join(path.dirname(file), `.regpick-${randomUUID()}.tmp`);
  const operation = exclusive && options.journalId;
  let temp = operation ? linkedTemp(file, operation) : randomTemp();
  const mode = options.mode ?? (previous ? previous.mode & 0o777 : undefined);
  const create = () => open(temp, "wx", mode !== undefined ? 0o600 : undefined);
  const handle = await create().catch((error: NodeJS.ErrnoException) => {
    if (!operation || error.code !== "EEXIST") throw error;
    // A previous recovery may have died before link(). Without a published
    // inode we cannot establish ownership, so leave that name untouched.
    temp = randomTemp();
    return create();
  });
  try {
    try {
      await handle.writeFile(content);
      // chmod after writing so the process umask cannot silently strip
      // group permissions or the executable bit from an existing file.
      if (mode !== undefined) await handle.chmod(mode);
      await handle.sync();
    } finally {
      await handle.close();
    }
    // Recheck the approved bytes as late as possible. An editor can save
    // during the backup, an earlier write, or the sync of this temporary file.
    if (expected !== undefined) {
      const target = await inspectPath(file);
      if (
        target.resolved !== file ||
        (expected !== null &&
          (!target.exists || !target.regular || computeHash(await readFile(file)) !== expected))
      )
        throw new Error(`Target changed while writing: ${file}`);
    }
    if (exclusive) {
      // Link publishes the complete new file only if no one created it first.
      await link(temp, file);
      await rm(temp);
    } else await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}
