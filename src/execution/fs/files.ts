import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, link, lstat, open, readFile, realpath, rename, rm } from "node:fs/promises";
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
  const resolved = path.resolve(real, path.relative(ancestor, absolute));
  return {
    resolved,
    exists: ancestor === absolute,
    regular: info.isFile(),
    mode: info.mode & 0o777,
  };
}

export async function writeAtomic(
  file: string,
  content: string | Uint8Array,
  options?: { mode?: number; exclusive?: boolean; expectedHash?: string | null },
) {
  const previous = await statIfPresent(file);
  const expected = options?.expectedHash;
  const exclusive = options?.exclusive || expected === null;
  if (previous) {
    if (exclusive) throw new Error(`File already exists: ${file}`);
    if (!previous.isFile()) throw new Error(`Expected a regular file: ${file}`);
    await access(file, constants.W_OK);
  }
  // Creating the temporary file in the same directory keeps rename on one filesystem.
  const temp = path.join(path.dirname(file), `.regpick-${randomUUID()}.tmp`);
  const mode = options?.mode ?? (previous ? previous.mode & 0o777 : undefined);
  const handle = await open(temp, "wx", mode !== undefined ? 0o600 : undefined);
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
