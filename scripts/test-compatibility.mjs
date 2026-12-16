import assert from "node:assert/strict";
import { releaseBaseline } from "./release-baseline.mjs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { execa } from "execa";

// Isolate each copy of the consumer next to its own node_modules/regpick.
// The baseline uses the same installed runtime dependencies as the candidate.
export async function testCompatibility(consumer, bin) {
  const plugin = "plugins-0.44.mts";
  const helpers = "plugin-tests-0.59.mts";
  const client = "consumer-0.44.mts";
  await compile(consumer, [client, plugin, helpers]);
  for (const version of ["0.44.0", "0.59.0", "0.72.0"]) {
    const baseline = join(consumer, "baseline-" + version);
    const released = join(baseline, "node_modules", "regpick");
    const archive = await releaseBaseline(version);
    await mkdir(released, { recursive: true });
    await execa("tar", ["-xzf", "-", "--strip-components=1"], { cwd: released, input: archive });
    await compile(baseline, version === "0.44.0" ? [client, plugin] : [plugin, helpers]);
    await testPluginUpgrade(consumer, baseline, released, bin, version);
    if (version === "0.44.0") await testConsumer(consumer, baseline, released, bin);
  }
}

// Separate programs prevent TypeScript from deduplicating package declarations.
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

async function testConsumer(consumer, baseline, released, bin) {
  const validators = await Promise.all(
    [released, join(consumer, "node_modules", "regpick")].map(async (dir) => {
      const schema = JSON.parse(await readFile(join(dir, "regpick.result.schema.json"), "utf8"));
      return new Ajv2020({ strict: true }).compile(schema);
    }),
  );
  const cwd = join(consumer, "compatibility");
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
    for (const validate of validators) assert.ok(validate(value), JSON.stringify(validate.errors));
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
  for (const dir of [baseline, consumer])
    await execa(process.execPath, [join(dir, "consumer-0.44.mjs")], {
      cwd,
      input: JSON.stringify([current, pending, error]),
    });
  console.log(
    "Verified the 0.44.0 TypeScript consumer and both JSON schemas on current, pending and error results.",
  );
}

async function testPluginUpgrade(consumer, baseline, released, bin, release) {
  const cwd = join(consumer, "plugin-upgrade-" + release);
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
  // Resolve the original JS against each installation, including the actual old CLI.
  const module = "plugins-0.44.mjs";
  await write("regpick.mjs", `export { default } from "../baseline-${release}/${module}";`);
  await write("tokens.json", "{}\n");
  await catalog(8);
  await execa(
    process.execPath,
    [join(released, "bin/regpick.js"), "add", "studio://ui", "card", "--offline", "--yes"],
    options("1"),
  );
  assert.equal(await read("card.ts"), "// card\nexport const card = true;");
  assert.equal(JSON.parse(await read("tokens.json")).size, 8);
  await copyFile(join(baseline, module), join(cwd, module));
  await write("regpick.mjs", `export { default } from "./${module}";`);
  if (release !== "0.44.0") {
    const helpers = "plugin-tests-0.59.mjs";
    await copyFile(join(baseline, helpers), join(cwd, helpers));
    for (const dir of [baseline, cwd])
      await execa(process.execPath, [join(dir, helpers)], options("1"));
  }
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
  console.log(`Verified a ${release} plugin project through upgrade, stale approval and removal.`);
}
