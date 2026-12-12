import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, link, lstat, open, realpath, rename, rm } from "node:fs/promises";
import path from "node:path";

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
  options?: { mode: number; exclusive?: boolean },
) {
  const previous = await statIfPresent(file);
  if (previous) {
    if (options?.exclusive) throw new Error(`File already exists: ${file}`);
    if (!previous.isFile()) throw new Error(`Expected a regular file: ${file}`);
    await access(file, constants.W_OK);
  }
  // Creating the temporary file in the same directory keeps rename on one filesystem.
  const temp = path.join(path.dirname(file), `.regpick-${randomUUID()}.tmp`);
  const handle = await open(
    temp,
    "wx",
    options ? 0o600 : previous ? previous.mode & 0o777 : undefined,
  );
  try {
    try {
      await handle.writeFile(content);
      if (options) await handle.chmod(options.mode);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (options?.exclusive) {
      // Link publishes the complete restored file only if no one recreated it.
      await link(temp, file);
      await rm(temp);
    } else await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}
