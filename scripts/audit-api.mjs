import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const json = async (file) => JSON.parse(await readFile(file, "utf8"));

async function inspectApi(dir, consumers = []) {
  const pkg = await json(join(dir, "package.json"));
  const entries = Object.entries(pkg.exports)
    .filter(([name]) => !name.endsWith(".json"))
    .map(([name, target]) => {
      const specifier = pkg.name + name.slice(1);
      assert.ok(target.types, `Missing declarations for ${specifier}`);
      return { specifier, file: join(dir, target.types) };
    });
  assert.ok(entries.some(({ specifier }) => specifier === pkg.name));
  const program = ts.createProgram([...consumers, ...entries.map(({ file }) => file)], {
    noEmit: true,
    strict: true,
    module: ts.ModuleKind.NodeNext,
    target: ts.ScriptTarget.ESNext,
    types: ["node"],
    typeRoots: [resolve("node_modules/@types")],
  });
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

  const schemas = {};
  for (const [key, file] of Object.entries(pkg.exports)) {
    if (!key.endsWith(".json") || key === "./package.json") continue;
    const schema = await json(join(dir, file));
    schemas[key] = createHash("sha256").update(JSON.stringify(schema)).digest("hex");
  }
  return {
    entries: entries
      .map(({ specifier, file }) => {
        const module = checker.getSymbolAtLocation(program.getSourceFile(file));
        assert.ok(module, `Missing declarations for ${specifier}`);
        const symbols = checker.getExportsOfModule(module);
        return {
          specifier,
          values: symbols
            .filter(isValue)
            .map((s) => s.name)
            .sort(),
          types: symbols
            .filter((s) => !isValue(s))
            .map((s) => s.name)
            .sort(),
        };
      })
      .sort((a, b) => (a.specifier < b.specifier ? -1 : a.specifier > b.specifier ? 1 : 0)),
    schemas,
  };
}

export async function auditApi(dir, consumers) {
  const result = await inspectApi(dir, consumers);
  const expected = await json(new URL("./public-api.json", import.meta.url));
  assert.deepEqual(result, expected);
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = process.argv[2] === "--snapshot" ? inspectApi : auditApi;
  console.log(JSON.stringify(await report(resolve(".")), null, 2));
}
