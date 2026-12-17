import { lstat, open, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { computeHash } from "@/core/hash.js";
import { decodeState } from "../stateFile.js";
import { isDeepStrictEqual } from "node:util";
import { LOCKFILE_NAME, isStatePath, type FileBackup } from "@/domain/models/state.js";
import { LockfileSchema } from "@/execution/lockfile/schema.js";
import { type JournalEntry } from "@/execution/journal/schema.js";
import { isGitMetadata, isProjectFile } from "@/domain/pathPolicy.js";
import { inspectRemoval, verifyRemoval } from "../fs/removal.js";
import { discardLinkedTemp, inspectPath, writeAtomic } from "@/execution/fs/files.js";

// Never store project source in the journal. Only derive temporary paths from
// digests, including the project and operation IDs, even when reading old state.
function location(root: string, id: string, file: FileBackup) {
  const key = computeHash(JSON.stringify([root, id, file.path, file.before, file.after]));
  return path.join(tmpdir(), `regpick-${key}.bak`);
}

function lockfileRecord(entry: JournalEntry): FileBackup | undefined {
  if (!entry.lockfileBeforeHash) return;
  return { path: LOCKFILE_NAME, before: entry.lockfileBeforeHash, after: entry.lockfileAfterHash };
}

async function current(root: string, file: FileBackup) {
  const target = path.resolve(root, file.path);
  const { resolved, exists, regular, mode } = await inspectPath(target);
  if (
    (exists ? !regular : file.after !== null) ||
    resolved !== target ||
    !isProjectFile(root, target) ||
    isGitMetadata(path.relative(root, target)) ||
    isStatePath(path.relative(root, target))
  )
    throw new Error(`Invalid recovery target: ${file.path}`);
  if (!exists) return { target, hash: null, data: null, mode };
  const data = await readFile(target);
  return { target, data, hash: computeHash(data), mode };
}

export async function saveBackups(cwd: string, entry: JournalEntry) {
  const lock = lockfileRecord(entry);
  if (!entry.backups.length && !lock) return;
  const root = await realpath(cwd);
  // Only the fixed lockfile name can bypass the state-path exclusion.
  if (lock) {
    const target = path.join(root, LOCKFILE_NAME);
    if (!(await lstat(target)).isFile()) throw new Error("Invalid lockfile");
    const bytes = await readFile(target);
    if (computeHash(bytes) !== lock.before) throw new Error("Lockfile changed while planning");
    await save(location(root, entry.id, lock), bytes);
  }
  for (const file of entry.backups) {
    const { data, hash, mode } = await current(root, file);
    if (!data || hash !== file.before || (file.after === null && file.mode !== mode))
      throw new Error(`Target changed while planning: ${file.path}`);
    await save(location(root, entry.id, file), data);
  }
}

async function save(backup: string, data: Uint8Array) {
  const handle = await open(backup, "wx", 0o600);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function verifiedBytes(root: string, id: string, file: FileBackup) {
  const backup = location(root, id, file);
  if (!(await lstat(backup)).isFile()) throw new Error(`Invalid backup: ${backup}`);
  const data = await readFile(backup);
  if (computeHash(data) !== file.before) throw new Error(`Backup checksum mismatch: ${file.path}`);
  return data;
}

export async function readLockfileBackup(cwd: string, entry: JournalEntry) {
  const lock = lockfileRecord(entry);
  if (!lock) throw new Error("Missing lockfile backup metadata");
  const data = await verifiedBytes(await realpath(cwd), entry.id, lock);
  const decoded = decodeState(LockfileSchema, data);
  if (!isDeepStrictEqual(decoded, entry.lockfileBackup))
    throw new Error("Lockfile backup differs from the journal");
  return data;
}

async function inspectRestore(root: string, id: string, file: FileBackup) {
  const { target, hash } = await current(root, file);
  // A crash during backup creation or a partial rollback can leave the
  // original in place. In that case no backup bytes are required.
  if (hash === file.before) return { target, data: null };
  if (hash !== file.after) throw new Error(`File has changed since installation: ${file.path}`);
  return { target, data: await verifiedBytes(root, id, file) };
}

// Check the whole rollback before touching the first target. Read one backup
// at a time and repeat the checks at mutation time to catch later edits.
export async function checkRollback(cwd: string, entry: JournalEntry) {
  const root = await realpath(cwd);
  const seen = new Set<string>();
  const claim = (target: string) => {
    if (seen.has(target)) throw new Error(`Overlapping recovery targets: ${target}`);
    seen.add(target);
  };
  for (const file of entry.backups) {
    const { target } = await inspectRestore(root, entry.id, file);
    claim(target);
  }
  for (const file of entry.plannedFiles) {
    const { target, exists } = await inspectRemoval(cwd, file, { journalId: entry.id });
    claim(target);
    if (exists) await verifyRemoval(target, entry.plannedHashes[file]);
  }
}

export async function restoreBackups(cwd: string, entry: JournalEntry) {
  if (!entry.backups.length) return;
  const root = await realpath(cwd);
  for (const file of entry.backups) {
    const { target, data } = await inspectRestore(root, entry.id, file);
    if (!data) {
      if (file.after === null) await discardLinkedTemp(target, entry.id);
      continue;
    }
    if (file.after === null)
      await writeAtomic(target, data, {
        mode: file.mode ?? 0o600,
        expectedHash: null,
        exclusive: true,
        journalId: entry.id,
      });
    else await writeAtomic(target, data, { expectedHash: file.after });
  }
}

export async function discardBackups(cwd: string, entry: JournalEntry) {
  const lock = lockfileRecord(entry);
  if (!entry.backups.length && !lock) return;
  const root = await realpath(cwd);
  if (lock) await rm(location(root, entry.id, lock), { force: true });
  for (const file of entry.backups) await rm(location(root, entry.id, file), { force: true });
}
