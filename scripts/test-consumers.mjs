import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { execa } from "execa";

export async function testConsumers(consumer, bin) {
  await compile(consumer, ["consumer.mts", "plugins.mts", "plugin-tests.mts"]);
  await testConsumer(consumer, bin);
  await testPlugins(consumer, bin);
}

async function compile(dir, files) {
  for (const file of files) await copyFile(join("scripts", file), join(dir, file));
  await execa(
    process.execPath,
    [
      resolve("node_modules/typescript/bin/tsc"),
      "--strict",
      "--module",
      "nodenext",
      "--target",
      "esnext",
      "--types",
      "node",
      "--typeRoots",
      resolve("node_modules/@types"),
      ...files,
    ],
    { cwd: dir },
  );
}

async function testConsumer(consumer, bin) {
  const schema = JSON.parse(
    await readFile(join(consumer, "node_modules/regpick/regpick.result.schema.json"), "utf8"),
  );
  const validate = new Ajv2020({ strict: true }).compile(schema);
  const cwd = join(consumer, "results");
  await mkdir(cwd);
  const registry = "catalog.json";
  const setContent = (content) =>
    writeFile(
      join(cwd, registry),
      JSON.stringify({
        items: [{ name: "button", files: [{ path: "button.ts", target: "button.ts", content }] }],
      }),
    );
  const preview = async (code, ...args) => {
    const result = await execa(bin, ["update", "--check", "--offline", "--json", ...args], {
      cwd,
      reject: false,
    });
    assert.equal(result.exitCode, code, result.stderr || result.stdout);
    const value = JSON.parse(result.stdout);
    assert.ok(validate(value), JSON.stringify(validate.errors));
    return value;
  };
  await setContent("old");
  // Check consumer API compatibility independently of obsolete disk formats.
  await execa(bin, ["add", registry, "button", "--offline", "--yes"], { cwd });
  const current = await preview(0);
  await setContent("new");
  const pending = await preview(1);
  const error = await preview(1, "--merge", "--overwrite");
  assert.equal(error.status, "error");
  await execa(process.execPath, [join(consumer, "consumer.mjs")], {
    cwd,
    input: JSON.stringify([current, pending, error]),
  });
  console.log("Verified the installed TypeScript consumer and CLI result schema.");
}

async function testPlugins(consumer, bin) {
  const cwd = join(consumer, "plugin-project");
  await mkdir(cwd);
  const read = (file) => readFile(join(cwd, file), "utf8");
  const write = (file, value) => writeFile(join(cwd, file), value);
  const catalog = (value) =>
    write(
      "catalog.json",
      JSON.stringify({
        items: [
          {
            name: "card",
            files: [{ path: "card.ts", target: "card.ts", content: "export const card = true;" }],
            resources: [{ kind: "studio:size", value }],
          },
        ],
      }),
    );
  const options = (version) => ({ cwd, env: { STUDIO_SIZE_VERSION: version } });
  const cli = (version, ...args) => execa(bin, [...args, "--offline"], options(version));
  await write("regpick.config.mjs", 'export { default } from "../plugins.mjs";');
  await write("tokens.json", "{}\n");
  await catalog(8);
  await cli("1", "add", "studio://ui", "card", "--yes");
  assert.equal(await read("card.ts"), "// card\nexport const card = true;");
  assert.equal(JSON.parse(await read("tokens.json")).size, 8);
  await execa(process.execPath, [join(consumer, "plugin-tests.mjs")], options("1"));
  await catalog(12);
  await cli("1", "validate", "studio://ui");
  await write("tokens.json", '{"local":true,"size":8}\n');
  const preview = async (version) =>
    JSON.parse((await cli(version, "update", "--diff", "--json")).stdout);
  const reviewed = await preview("1");
  const changed = await preview("2");
  assert.ok(reviewed.planId && changed.planId);
  assert.notEqual(changed.planId, reviewed.planId);
  await assert.rejects(
    cli("2", "update", "--yes", "--expect-plan", reviewed.planId),
    /no longer matches/,
  );
  assert.equal(await read("tokens.json"), '{"local":true,"size":8}\n');
  await cli("2", "update", "--yes", "--expect-plan", changed.planId);
  assert.deepEqual(JSON.parse(await read("tokens.json")), { local: true, size: 12 });
  await cli("2", "update", "--check");
  await execa(bin, ["remove", "card", "--yes"], options("2"));
  assert.deepEqual(JSON.parse(await read("tokens.json")), { local: true });
  await assert.rejects(read("card.ts"), { code: "ENOENT" });
  console.log("Verified plugin helpers, stale approval and removal.");
}
