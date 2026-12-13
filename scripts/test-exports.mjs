import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { execa } from "execa";
import ts from "typescript";

// Compile the consumer and the declarations shipped in the installed tarball.
// JSON schemas have no corresponding JS entry point.
export async function testExports(consumer, pkg) {
  const entries = Object.entries(pkg.exports)
    .filter(([name]) => !name.endsWith(".json"))
    .map(([name, target]) => {
      const specifier = pkg.name + name.slice(1);
      assert.ok(target.types, `Missing declarations for ${specifier}`);
      return { specifier, file: join(consumer, "node_modules", pkg.name, target.types) };
    });
  assert.ok(entries.some(({ specifier }) => specifier === pkg.name));
  const program = ts.createProgram(
    [join(consumer, "config.ts"), ...entries.map(({ file }) => file)],
    {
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
  function isValue(symbol) {
    if (symbol.declarations?.some(ts.isTypeOnlyExportDeclaration)) return false;
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    return (target.flags & ts.SymbolFlags.Value) !== 0;
  }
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
  for (const { specifier, file } of entries) {
    const module = checker.getSymbolAtLocation(program.getSourceFile(file));
    assert.ok(module, `Missing module for ${specifier}`);
    const symbols = checker.getExportsOfModule(module);
    const expected = symbols
      .filter(isValue)
      .map((symbol) => symbol.name)
      .sort();
    assert.deepEqual({ [specifier]: actual[specifier] }, { [specifier]: expected });
    console.log(
      `Verified ${specifier} (values=${expected.length}, types only=${symbols.length - expected.length}).`,
    );
  }
}
