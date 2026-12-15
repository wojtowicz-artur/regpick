import { execa } from "execa";
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

describe("installation targets", () => {
  const cli = path.resolve("bin/regpick.js");
  let root: string;
  let cwd: string;
  let other: string;
  const install = (...targets: string[]) => {
    const files = targets.map((target, i) => ({
      path: `file-${i}.ts`,
      target,
      content: "generated",
    }));
    return writeFile(
      path.join(cwd, "registry.json"),
      JSON.stringify({ items: [{ name: "button", files }] }),
    ).then(() =>
      execa("node", [cli, "add", "registry.json", "button", "--yes", "--overwrite"], { cwd }),
    );
  };
  const unchanged = async () => {
    const files = await readdir(cwd);
    for (const name of ["regpick.lock.json", ".regpick-journal.json", "first.ts"]) {
      expect(files).not.toContain(name);
    }
  };

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "regpick-targets-"));
    cwd = path.join(root, "project");
    other = path.join(root, "other");
    await mkdir(cwd);
    await mkdir(other);
    return () => rm(root, { force: true, recursive: true });
  });

  it("checks missing parents below a linked directory before committing any file", async () => {
    await symlink(other, path.join(cwd, "linked"), "junction");
    await expect(install("first.ts", "linked/new/src/button.ts")).rejects.toThrow(
      /outside project/,
    );
    await unchanged();
    expect(await readdir(other)).toEqual([]);
  });

  it("honors the explicit option to write outside the project", async () => {
    await writeFile(
      path.join(cwd, "regpick.config.json"),
      '{"install":{"allowOutsideProject":true}}',
    );
    await install("../other/new/button.ts");
    expect(await readFile(path.join(other, "new/button.ts"), "utf8")).toBe("generated");
  });

  it("checks external access once needed without loading registry plugins", async () => {
    const file = path.join(cwd, "regpick.config.json");
    await writeFile(file, '{"install":{"allowOutsideProject":true}}');
    await install("../other/button.ts");
    await writeFile(file, '{"install":{"allowOutsideProject":true},"plugins":["./missing.mjs"]}');
    expect((await execa("node", [cli, "status"], { cwd })).stdout).toContain("clean");
    await execa("node", [cli, "doctor"], { cwd });
    await writeFile(file, "{}");
    await expect(execa("node", [cli, "status"], { cwd })).rejects.toThrow(/outside project/);
    await expect(execa("node", [cli, "doctor"], { cwd })).rejects.toThrow(/outside project/);
  }, 15000);

  it("allows linked directories inside a project but detects duplicate resolved destinations", async () => {
    const ui = path.join(cwd, "ui");
    await mkdir(ui);
    await symlink(ui, path.join(cwd, "linked"), "junction");
    await expect(install("ui/button.ts", "linked/button.ts")).rejects.toThrow(/same path/);
    await unchanged();
    expect(await readdir(ui)).toEqual([]);
    await install("linked/button.ts");
    expect(await readFile(path.join(ui, "button.ts"), "utf8")).toBe("generated");
  });

  it("replaces a hard-linked file without changing the other copy", async () => {
    const original = path.join(other, "original.ts");
    await writeFile(original, "original");
    await chmod(original, 0o775);
    const mode = (await stat(original)).mode & 0o777;
    await link(original, path.join(cwd, "button.ts"));
    await install("button.ts");
    expect(await readFile(original, "utf8")).toBe("original");
    expect((await stat(path.join(cwd, "button.ts"))).mode & 0o777).toBe(mode);
    expect(await readFile(path.join(cwd, "button.ts"), "utf8")).toBe("generated");
  });

  it("protects repository metadata even through a linked directory", async () => {
    const metadata = path.join(cwd, ".git");
    await mkdir(metadata);
    await writeFile(path.join(metadata, "keep"), "local");
    await symlink(metadata, path.join(cwd, "linked"), "junction");
    for (const file of [".git/keep", "linked/keep", "nested/.GIT/new"]) {
      await expect(install("first.ts", file)).rejects.toThrow(/Protected Git metadata/);
      await unchanged();
    }
    expect(await readFile(path.join(metadata, "keep"), "utf8")).toBe("local");
    await install(".github/example.ts");
    expect(await readFile(path.join(cwd, ".github/example.ts"), "utf8")).toBe("generated");
  }, 15000);

  it.each(["regpick.lock.json", ".regpick-journal.json", ".regpick-journal.json/child"])(
    "protects %s from registry writes",
    async (file) => {
      await expect(install("first.ts", file)).rejects.toThrow(/state files/);
      await unchanged();
    },
  );

  it("checks a late directory collision across batches even after visiting siblings", async () => {
    const siblings = Array.from({ length: 10 }, (_, i) => `ui/icons/icon-${i}.ts`);
    await expect(install(...siblings, "ui/forms/nested/input.ts", "ui/forms")).rejects.toThrow(
      /also required as a directory/,
    );
    await unchanged();
    expect(await readdir(cwd)).not.toContain("ui");
  });

  it("rechecks a changed directory alias on the next operation", async () => {
    await mkdir(path.join(cwd, "ui"));
    const alias = path.join(cwd, "linked");
    await symlink(path.join(cwd, "ui"), alias, "junction");
    await install("linked/button.ts");
    const lock = await readFile(path.join(cwd, "regpick.lock.json"), "utf8");
    await rm(alias);
    await symlink(other, alias, "junction");
    await expect(install("linked/button.ts")).rejects.toThrow(/outside project/);
    expect(await readdir(other)).toEqual([]);
    expect(await readFile(path.join(cwd, "regpick.lock.json"), "utf8")).toBe(lock);
  });

  it("rejects a file that a later target would need as its parent directory", async () => {
    await expect(install("first.ts", "ui", "ui/child/button.ts")).rejects.toThrow(
      /also required as a directory/,
    );
    await unchanged();
  });
});
