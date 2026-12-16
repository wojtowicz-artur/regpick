import assert from "node:assert/strict";
import { join } from "node:path";
import { execa } from "execa";
import { auditApi } from "./audit-api.mjs";

// Compile the consumer and the declarations shipped in the installed tarball.
// JSON schemas have no corresponding JS entry point.
export async function testExports(consumer, pkg) {
  const { entries } = await auditApi(join(consumer, "node_modules", pkg.name), [
    join(consumer, "config.ts"),
  ]);
  // Resolve bare imports from the consumer, outside the package's own scope.
  const { stdout } = await execa(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const entries = {};
     for (const name of process.argv.slice(1)) entries[name] = Object.keys(await import(name)).sort();
     console.log(JSON.stringify(entries));`,
      ...entries.map(({ specifier }) => specifier),
    ],
    { cwd: consumer },
  );
  const actual = JSON.parse(stdout);
  for (const { specifier, values, types } of entries) {
    assert.deepEqual({ [specifier]: actual[specifier] }, { [specifier]: values });
    console.log(`Verified ${specifier} (values=${values.length}, types only=${types.length}).`);
  }
}
