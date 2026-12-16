// Report candidates, never remove an export automatically. A type can be part
// of a public signature without being directly exported from an entry point.
import ts from "typescript";
import path from "node:path";

const config = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
const { fileNames, options } = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd());
const program = ts.createProgram([...fileNames, "scripts/generate-schemas.ts"], options);
const checker = program.getTypeChecker();
const root = path.resolve("src") + path.sep;
const used = new Set();
const tests = new Set();
const candidates = new Map();
const publicEntries = new Set(["config.ts", "plugin.ts", "review.ts", "write.ts"]);
const original = (symbol) =>
  symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
for (const file of program.getSourceFiles()) {
  const name = path.resolve(file.fileName);
  const local = name.startsWith(root);
  if (!local && !name.endsWith(path.normalize("/scripts/generate-schemas.ts"))) continue;
  const relative = name.slice(root.length).split(path.sep).join("/");
  const isTest = relative.includes("__tests__/");
  const consumers = isTest ? tests : used;
  const module = checker.getSymbolAtLocation(file);
  if (local && !isTest && module) {
    for (const exp of checker.getExportsOfModule(module)) {
      const symbol = original(exp);
      if (publicEntries.has(relative)) used.add(symbol);
      else if (symbol.declarations?.some((decl) => decl.getSourceFile() === file))
        candidates.set(symbol, relative + "#" + exp.name);
    }
  }
  function visit(node) {
    if (ts.isImportSpecifier(node) || (ts.isImportClause(node) && node.name)) {
      const symbol = checker.getSymbolAtLocation(node.name);
      if (symbol) consumers.add(original(symbol));
    }
    // A computed property can select any member of a module namespace.
    if (
      ts.isNamespaceImport(node) ||
      (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
    ) {
      const spec = ts.isNamespaceImport(node)
        ? node.parent.parent.moduleSpecifier
        : node.arguments[0];
      const symbol = spec && checker.getSymbolAtLocation(spec);
      if (symbol)
        for (const exp of checker.getExportsOfModule(symbol)) consumers.add(original(exp));
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
}
const report = { testOnly: [], noImporter: [] };
for (const [symbol, name] of candidates) {
  if (!used.has(symbol)) report[tests.has(symbol) ? "testOnly" : "noImporter"].push(name);
}
for (const names of Object.values(report)) names.sort();
console.log(JSON.stringify(report, null, 2));
