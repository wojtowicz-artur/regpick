import { readFile, realpath, unlink } from "node:fs/promises";
import path from "node:path";
import { computeHash } from "@/core/hash.js";
import { isStatePath } from "@/domain/models/state.js";
import { isGitMetadata, isProjectFile } from "@/domain/pathPolicy.js";
import { discardLinkedTemp, inspectPath, isMissing } from "./files.js";
import type { RemovalGuard } from "./port.js";

// Resolve a physical journal path even when recovery uses a checkout alias.
// Preflight must leave all files, including temporary links, untouched.
export async function inspectRemoval(cwd: string, file: string, guard: RemovalGuard) {
  const target = path.resolve(cwd, file);
  const root = await realpath(cwd);
  const base = "journalId" in guard && !isProjectFile(cwd, target) ? root : cwd;
  const relative = path.relative(base, target);
  if (!isProjectFile(base, target) || isStatePath(relative) || isGitMetadata(relative))
    throw new Error(`Refusing to remove a protected path: ${file}`);
  const { exists, regular, resolved } = await inspectPath(target);
  const expected = "expectedPath" in guard ? guard.expectedPath : path.resolve(root, relative);
  const physical = path.relative(root, resolved);
  if (
    expected !== resolved ||
    !isProjectFile(root, resolved) ||
    isGitMetadata(physical) ||
    isStatePath(physical)
  )
    throw new Error(`Refusing to remove a protected path: ${file}`);
  if (exists && !regular) throw new Error(`Expected a regular file: ${file}`);
  return { target: resolved, exists };
}

export async function verifyRemoval(target: string, expectedHash: string) {
  if (!expectedHash) throw new Error("The journal has no checksum. Move the file to safety");
  if (computeHash(await readFile(target)) !== expectedHash)
    throw new Error(`File has changed since installation: ${target}`);
}

export async function removeProjectFile(
  cwd: string,
  file: string,
  expectedHash: string,
  guard: RemovalGuard,
) {
  const { target, exists } = await inspectRemoval(cwd, file, guard);
  if (!exists) return;
  try {
    if ("journalId" in guard) await discardLinkedTemp(target, guard.journalId);
    await verifyRemoval(target, expectedHash);
    await unlink(target);
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
}
