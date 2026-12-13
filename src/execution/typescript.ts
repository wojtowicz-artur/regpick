import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { TypecheckResult } from "@/domain/models/results.js";
import { isGitMetadata, isProjectFile } from "@/domain/pathPolicy.js";

type Compiler = typeof import("typescript");
const incomplete = (reason: string) => ({ status: "incomplete", reason }) as const;

// TypeScript is an explicit, trusted project dependency. Never download a
// compiler, run tsc, or load a compiler selected by a registry item.
export function checkProjectTypes(
  cwd: string,
  name: string,
  sources: ReadonlyMap<string, string>,
): TypecheckResult {
  const config = path.resolve(cwd, name);
  if (
    path.isAbsolute(name) ||
    !isProjectFile(cwd, config) ||
    isGitMetadata(name) ||
    !/\.json$/i.test(config)
  )
    return incomplete("Choose a project-relative tsconfig JSON file.");
  try {
    const root = realpathSync(cwd);
    const resolved = realpathSync(config);
    if (!isProjectFile(root, resolved) || isGitMetadata(path.relative(root, resolved)))
      return incomplete("Choose a TypeScript configuration inside the project.");
  } catch {
    return incomplete("Cannot read the TypeScript configuration. Check the tsconfig path.");
  }
  let ts: Compiler;
  try {
    const load = createRequire(path.join(cwd, "package.json"));
    ts = load("typescript");
  } catch {
    return incomplete("Install TypeScript in the trusted project before checking types.");
  }
  try {
    return inspect(ts, cwd, config, sources);
  } catch {
    // Compiler exceptions may contain absolute paths, source text or secrets.
    return incomplete(
      "Could not check the proposed files. Check the project's TypeScript version and configuration.",
    );
  }
}

function inspect(
  ts: Compiler,
  cwd: string,
  config: string,
  sources: ReadonlyMap<string, string>,
): TypecheckResult {
  const options = { noEmit: true, noCheck: false, traceResolution: false };
  const project = ts.getParsedCommandLineOfConfigFile(config, options, {
    ...ts.sys,
    getCurrentDirectory: () => cwd,
    onUnRecoverableConfigFileDiagnostic: () => {},
  });
  if (!project || ts.getConfigFileParsingDiagnostics(project).some((d) => d.code !== 18003))
    return incomplete("Invalid TypeScript configuration. Check it with tsc --noEmit.");
  if (project.projectReferences?.length)
    return incomplete("Choose a single TypeScript configuration without project references.");

  // A new component can create the first file under an include glob. Overlay
  // directories as well as file lookups so existing consumers see new imports.
  const host = ts.createCompilerHost(project.options);
  const key = (file: string) => host.getCanonicalFileName(path.resolve(cwd, file));
  const overlay = new Map<string, string>();
  const directories = new Set<string>();
  const roots = new Set(project.fileNames);
  for (const [file, content] of sources) {
    if (!isProjectFile(cwd, file) || overlay.has(key(file)))
      return incomplete("Expected unique TypeScript files inside the project.");
    overlay.set(key(file), content);
    roots.add(file);
    for (let dir = path.dirname(file); dir !== path.dirname(dir); dir = path.dirname(dir))
      directories.add(key(dir));
  }
  const { readFile, fileExists, directoryExists } = host;
  host.getCurrentDirectory = () => cwd;
  host.readFile = (file) => overlay.get(key(file)) ?? readFile(file);
  host.fileExists = (file) => overlay.has(key(file)) || fileExists(file);
  host.directoryExists = (dir) => directories.has(key(dir)) || !!directoryExists?.(dir);
  host.trace = () => {};
  host.writeFile = () => {
    throw new Error("Unexpected TypeScript write.");
  };
  const program = ts.createProgram([...roots], project.options, host);
  for (const [file, content] of sources) {
    const text = program.getSourceFile(file)?.text;
    if (text !== content && text !== content.replace(/^\uFEFF/, ""))
      return incomplete("The compiler could not read every proposed TypeScript file.");
  }
  const diagnostics = ts.getPreEmitDiagnostics(program);
  return {
    status: diagnostics.length ? "failed" : "passed",
    checkedFiles: sources.size,
    diagnosticCount: diagnostics.length,
    // Preserve actionable locations without copying source literals into JSON.
    diagnostics: diagnostics.slice(0, 20).map(({ file, code, start }) => {
      if (!file || start === undefined || !isProjectFile(cwd, file.fileName)) return { code };
      const { line, character } = file.getLineAndCharacterOfPosition(start);
      return {
        code,
        file: path.relative(cwd, file.fileName).split(path.sep).join("/"),
        line: line + 1,
        column: character + 1,
      };
    }),
  };
}
