import { lstat, open, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { computeHash } from "@/core/hash.js";
import { isStatePath, type JournalEntry, type FileBackup } from "@/domain/models/state.js";
import { isGitMetadata, isProjectFile } from "@/domain/pathPolicy.js";
import { discardLinkedTemp, inspectPath, writeAtomic } from "@/execution/fs/files.js";

// Never store project source in the journal. Only derive temporary paths from
// digests, including the project and operation IDs, even when reading old state.
function location(root: string, id: string, file: FileBackup) {
  const key = computeHash(JSON.stringify([root, id, file.path, file.before, file.after]));
  return path.join(tmpdir(), `regpick-${key}.bak`);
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
  if (!entry.backups?.length) return;
  const root = await realpath(cwd);
  for (const file of entry.backups) {
    const { data, hash, mode } = await current(root, file);
    if (!data || hash !== file.before || (file.after === null && file.mode !== mode))
      throw new Error(`Target changed while planning: ${file.path}`);
    const handle = await open(location(root, entry.id, file), "wx", 0o600);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
}

export async function restoreBackups(cwd: string, entry: JournalEntry) {
  if (!entry.backups?.length) return;
  const root = await realpath(cwd);
  for (const file of entry.backups) {
    const { target, hash } = await current(root, file);
    // Also covers interruption while creating backups and a retry after partial recovery.
    if (hash === file.before) {
      if (file.after === null) await discardLinkedTemp(target, entry.id);
      continue;
    }
    if (hash !== file.after) throw new Error(`File has changed since installation: ${file.path}`);
    const backup = location(root, entry.id, file);
    if (!(await lstat(backup)).isFile()) throw new Error(`Invalid backup: ${backup}`);
    const data = await readFile(backup);
    if (computeHash(data) !== file.before)
      throw new Error(`Backup checksum mismatch: ${file.path}`);
    if (file.after === null)
      await writeAtomic(target, data, {
        mode: file.mode ?? 0o600,
        exclusive: true,
        journalId: entry.id,
      });
    else await writeAtomic(target, data, { expectedHash: file.after });
  }
}

export async function discardBackups(cwd: string, entry: JournalEntry) {
  if (!entry.backups?.length) return;
  const root = await realpath(cwd);
  for (const file of entry.backups) await rm(location(root, entry.id, file), { force: true });
}
