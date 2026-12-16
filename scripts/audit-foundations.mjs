// Source inventory for architecture reviews. Includes type-only and literal dynamic imports.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const files = readdirSync("src", { recursive: true, encoding: "utf8" })
  .map((file) => file.split(path.sep).join("/"))
  .filter((file) => file.endsWith(".ts"))
  .sort();
const production = files.filter((file) => !file.includes("__tests__/"));
const graph = new Map(production.map((file) => [file, new Set()]));
const modules = Object.create(null);
const dependencies = new Map();
const inventory = [];
const markers = { lockfileVersion: [], legacy: [], apiVersion: [] };
const testVersionSites = [];
let testLines = 0;
const group = (file) => (file.includes("/") ? file.split("/")[0] : "(root)");
for (const file of files) {
  const text = readFileSync("src/" + file, "utf8");
  const sourceLines = text.trimEnd().split(/\r?\n/);
  const lines = sourceLines.length;
  if (!graph.has(file)) {
    testLines += lines;
    sourceLines.forEach((line, i) => {
      if (line.includes("lockfileVersion")) testVersionSites.push(file + ":" + (i + 1));
    });
    continue;
  }
  const bucket = (modules[group(file)] ??= { files: 0, lines: 0, effect: 0 });
  bucket.files++;
  bucket.lines += lines;
  const external = new Set();
  for (const { fileName: spec } of ts.preProcessFile(text, true, true).importedFiles) {
    if (spec.startsWith("@/") || spec.startsWith(".")) {
      const local = spec.startsWith("@/")
        ? spec.slice(2)
        : path.posix.join(path.posix.dirname(file), spec);
      const target = local.replace(/\.js$/, ".ts");
      if (graph.has(target)) graph.get(file).add(target);
      else if (!target.endsWith(".json")) throw Error(file + " unresolved import " + spec);
    } else if (!spec.startsWith("node:")) {
      external.add(
        spec
          .split("/")
          .slice(0, spec.startsWith("@") ? 2 : 1)
          .join("/"),
      );
    }
  }
  for (const name of external) {
    if (!dependencies.has(name)) dependencies.set(name, []);
    dependencies.get(name).push(file);
  }
  if (external.has("effect")) bucket.effect++;
  for (const [name, hits] of Object.entries(markers)) {
    sourceLines.forEach((line, i) => {
      if (line.toLowerCase().includes(name.toLowerCase())) hits.push(file + ":" + (i + 1));
    });
  }
  inventory.push({ file, lines, imports: graph.get(file).size });
}
const incoming = new Map(production.map((file) => [file, 0]));
for (const targets of graph.values())
  for (const file of targets) incoming.set(file, incoming.get(file) + 1);
const entryPoints = ["index.ts", "config.ts", "plugin.ts", "write.ts", "review.ts"];
const reachable = new Set();
const stack = new Set();
function visit(file) {
  if (stack.has(file)) throw Error("Cycle through " + file);
  if (reachable.has(file)) return;
  reachable.add(file);
  stack.add(file);
  for (const target of graph.get(file)) visit(target);
  stack.delete(file);
}
for (const file of entryPoints) visit(file);
const outsideEntries = production.filter((file) => !reachable.has(file));
// The generator is a separate build-time consumer of source files.
const generator = "scripts/generate-schemas.ts";
const imports = ts.preProcessFile(readFileSync(generator, "utf8"), true, true).importedFiles;
for (const { fileName } of imports) {
  if (fileName.startsWith("../src/")) visit(fileName.slice(7).replace(/\.js$/, ".ts"));
}
const unreachable = production.filter((file) => !reachable.has(file));
for (const file of unreachable) visit(file);
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const unusedCandidates = Object.keys(pkg.dependencies).filter((name) => !dependencies.has(name));
const totals = {
  files: production.length,
  lines: inventory.reduce((n, item) => n + item.lines, 0),
  edges: inventory.reduce((n, item) => n + item.imports, 0),
  testAndHelperFiles: files.length - production.length,
  testLines,
};
const ranked = inventory.map((item) => ({ ...item, importers: incoming.get(item.file) }));
const top = (key) => ranked.toSorted((a, b) => b[key] - a[key]).slice(0, 10);
console.log(
  JSON.stringify(
    {
      totals,
      modules,
      entryPoints,
      outsideEntries,
      unreachable,
      unusedCandidates,
      testVersionSites,
      largest: top("lines"),
      mostImported: top("importers"),
      mostImports: top("imports"),
      dependencies: Object.fromEntries(dependencies),
      markers,
    },
    null,
    2,
  ),
);
