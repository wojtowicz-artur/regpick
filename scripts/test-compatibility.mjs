import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { execa } from "execa";

// Isolate each copy of the consumer next to its own node_modules/regpick.
// The baseline uses the same installed runtime dependencies as the candidate.
export async function testCompatibility(consumer, bin) {
  const baseline = join(consumer, "baseline");
  const released = join(baseline, "node_modules", "regpick");
  const archive = await readFile("website/public/releases/regpick-0.44.0.tgz");
  assert.equal(
    createHash("sha256").update(archive).digest("hex"),
    "a27c636eec3feef443a20e4614b943f880be411209e7065813e09a061da4db06",
  );
  await mkdir(released, { recursive: true });
  await execa("tar", ["-xzf", "-", "--strip-components=1"], { cwd: released, input: archive });
  const validators = await Promise.all(
    [released, join(consumer, "node_modules", "regpick")].map(async (dir) => {
      const schema = JSON.parse(await readFile(join(dir, "regpick.result.schema.json"), "utf8"));
      return new Ajv2020({ strict: true }).compile(schema);
    }),
  );
  // Separate programs prevent TypeScript from deduplicating packages with the
  // same version while main still carries the released package.json version.
  for (const dir of [baseline, consumer]) {
    const file = join(dir, "consumer-0.44.mts");
    await copyFile("scripts/consumer-0.44.mts", file);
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
        file,
      ],
      { cwd: dir },
    );
  }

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
  await execa(
    process.execPath,
    [join(released, "bin/regpick.js"), "add", registry, "button", "--offline", "--yes"],
    { cwd },
  );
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
