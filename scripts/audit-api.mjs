import assert from "node:assert/strict";
import { releaseBaseline } from "./release-baseline.mjs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { execa } from "execa";
import ts from "typescript";

const readPackage = async (dir) => JSON.parse(await readFile(join(dir, "package.json"), "utf8"));

// Compare independent declaration roots even when release-it has not bumped the version.
export async function auditApi(candidate) {
  const legacy = await compareApi(candidate, "0.59.0");
  const recent = await compareApi(candidate, "0.72.0");
  return { ...legacy, recent };
}

async function compareApi(candidate, version) {
  const archive = await releaseBaseline(version);
  const baseline = await mkdtemp(join(tmpdir(), "regpick-api-"));
  try {
    await execa("tar", ["-xzf", "-", "--strip-components=1"], { cwd: baseline, input: archive });
    const old = await readPackage(baseline);
    const current = await readPackage(candidate);
    assert.equal(old.version, version);
    assert.equal(current.name, old.name);
    const entries = [];
    for (const [key, target] of Object.entries(old.exports)) {
      const next = current.exports[key];
      assert.ok(next, "Removed package export " + key);
      if (key.endsWith(".json")) {
        if (key !== "./package.json")
          assert.deepEqual(
            JSON.parse(await readFile(join(candidate, next), "utf8")),
            JSON.parse(await readFile(join(baseline, target), "utf8")),
            key,
          );
        continue;
      }
      entries.push({
        name: old.name + key.slice(1),
        before: join(baseline, target.types),
        after: join(candidate, next.types),
      });
    }
    const program = ts.createProgram(
      [
        resolve("scripts/consumer-0.59.mts"),
        ...entries.flatMap(({ before, after }) => [before, after]),
      ],
      {
        paths: {
          baseline: [join(baseline, old.exports["."].types)],
          candidate: [join(candidate, current.exports["."].types)],
        },
        noEmit: true,
        strict: true,
        module: ts.ModuleKind.NodeNext,
        target: ts.ScriptTarget.ESNext,
        types: ["node"],
        typeRoots: [resolve("node_modules/@types")],
      },
    );
    const diagnostics = ts.getPreEmitDiagnostics(program);
    if (diagnostics.length)
      throw new Error(
        ts.formatDiagnostics(diagnostics, ts.createCompilerHost(program.getCompilerOptions())),
      );
    const checker = program.getTypeChecker();
    function inventory(file) {
      const module = checker.getSymbolAtLocation(program.getSourceFile(file));
      assert.ok(module, "Missing declarations in " + file);
      const symbols = new Map();
      for (const symbol of checker.getExportsOfModule(module)) {
        const target =
          symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
        const value =
          Boolean(target.flags & ts.SymbolFlags.Value) &&
          !symbol.declarations?.some(ts.isTypeOnlyExportDeclaration);
        const type = value
          ? checker.getTypeOfSymbol(target)
          : checker.getDeclaredTypeOfSymbol(target);
        symbols.set(symbol.name, { value, type });
      }
      return symbols;
    }
    const report = [];
    for (const { name, before, after } of entries) {
      const previous = inventory(before);
      const next = inventory(after);
      const values = [],
        types = [];
      for (const [key, original] of previous) {
        const replacement = next.get(key);
        const label = name + "." + key;
        // The positional transform was retired. All other exports remain required.
        if (label === "regpick.TransformContext") {
          assert.ok(!replacement, "Removed transform context reintroduced");
          continue;
        }
        assert.ok(replacement, "Removed export " + label);
        assert.equal(replacement.value, original.value, "Changed export kind " + label);
        (original.value ? values : types).push(key);
        // The consumer checks these generic aliases at each supported operation.
        if (
          name === "regpick" &&
          [
            // The consumer checks the exact new plugin union and the surrounding configuration.
            "RegpickPlugin",
            "PluginConfig",
            "RegpickConfig",
            "RegpickConfigInput",
            "defineConfig",
            "RegpickResponse",
            "Project",
            "openProject",
            "ProjectPlan",
            "ProjectReference",
            "ConflictReview",
            "ProjectDraft",
          ].includes(key)
        )
          continue;
        assert.ok(
          checker.isTypeAssignableTo(replacement.type, original.type),
          "Incompatible replacement " + label,
        );
        if (!original.value)
          assert.ok(
            checker.isTypeAssignableTo(original.type, replacement.type),
            "Incompatible input " + label,
          );
      }
      report.push({
        name,
        values: values.sort(),
        types: types.sort(),
        removed: [...previous.keys()].filter((k) => !next.has(k)).sort(),
        added: [...next.keys()].filter((k) => !previous.has(k)).sort(),
      });
    }
    return { baseline: old.version, candidate: current.version, entries: report };
  } finally {
    await rm(baseline, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(await auditApi(resolve(".")), null, 2));
