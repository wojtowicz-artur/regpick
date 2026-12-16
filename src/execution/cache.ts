import { projectPath } from "./fs/projectPath.js";
import { mkdir, readFile, readdir, unlink } from "node:fs/promises";
import { homedir, platform } from "node:os";
import path from "node:path";
import { computeHash } from "@/core/hash.js";
import { isMissing, statIfPresent, writeAtomic } from "./fs/files.js";

type Kind = "http" | "base";
const managedName = /^(?:http|base)-[a-f0-9]{64}\.cache$/;

function cacheHome() {
  const custom = process.env.REGPICK_CACHE_DIR;
  if (custom && !path.isAbsolute(custom))
    throw new Error("REGPICK_CACHE_DIR must be an absolute path.");
  const configured = custom || process.env.XDG_CACHE_HOME;
  if (configured && path.isAbsolute(configured)) return configured;
  if (platform() === "win32")
    return process.env.LOCALAPPDATA || path.join(homedir(), "AppData", "Local");
  return platform() === "darwin"
    ? path.join(homedir(), "Library", "Caches")
    : path.join(homedir(), ".cache");
}

async function privateDirectory(dir: string, create: boolean) {
  if (create) {
    try {
      await mkdir(dir, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  const stat = await statIfPresent(dir);
  if (!stat) return false;
  if (
    !stat.isDirectory() ||
    (process.getuid && (stat.uid !== process.getuid() || stat.mode & 0o077))
  )
    throw new Error(`Expected a private cache directory: ${dir}`);
  return true;
}

// The namespace is local to this project and user. URL credentials or query
// parameters must not appear in the directory listing or in filenames.
export function createProjectCache(cwd: string) {
  const home = cacheHome();
  const parent = path.join(home, "regpick");
  const directory = path.join(parent, "v1-" + computeHash(projectPath(cwd)));
  const entry = (kind: Kind, key: string) => `${kind}-${computeHash(key)}.cache`;
  const ready = async (create: boolean) => {
    if (create) await mkdir(home, { recursive: true, mode: 0o700 });
    return (await privateDirectory(parent, create)) && (await privateDirectory(directory, create));
  };
  const remove = async (name: string) => {
    if (!managedName.test(name)) throw new Error("Invalid cache entry");
    const file = path.join(directory, name);
    if (!(await statIfPresent(file))?.isFile()) return false;
    try {
      await unlink(file);
      return true;
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
  };

  return {
    async read(kind: Kind, key: string) {
      if (!(await ready(false))) return;
      const name = entry(kind, key);
      const file = path.join(directory, name);
      if (!(await statIfPresent(file))?.isFile()) return;
      let content: string;
      try {
        content = await readFile(file, "utf8");
      } catch (error) {
        if (isMissing(error)) return;
        throw error;
      }
      const payload = content.slice(65);
      if (content[64] !== "\n" || computeHash(name + "\n" + payload) !== content.slice(0, 64))
        return;
      return payload;
    },
    async write(kind: Kind, key: string, payload: string) {
      if (!(await ready(true))) throw new Error("Cache directory disappeared");
      const name = entry(kind, key);
      const checksum = computeHash(name + "\n" + payload);
      await writeAtomic(path.join(directory, name), checksum + "\n" + payload, {
        mode: 0o600,
        replace: true,
      });
    },
    async forget(kind: Kind, key: string) {
      if (await ready(false)) await remove(entry(kind, key));
    },
    async list() {
      const entries = [];
      if (await ready(false)) {
        for (const name of (await readdir(directory))
          .filter((name) => managedName.test(name))
          .sort()) {
          const stat = await statIfPresent(path.join(directory, name));
          if (stat?.isFile())
            entries.push({ name, bytes: stat.size, modifiedAt: stat.mtime.toISOString() });
        }
      }
      return entries;
    },
    async clean(names: readonly string[]) {
      let count = 0;
      if (await ready(false)) {
        for (const name of names) if (await remove(name)) count++;
      }
      return count;
    },
  };
}

export type ProjectCache = ReturnType<typeof createProjectCache>;
