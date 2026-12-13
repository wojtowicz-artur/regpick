// Pipe a fresh Regpick --diff --json result to this script in the same project.
// TypeScript sees the proposed TS files in memory. Never emit or execute them.
import { readFileSync, lstatSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import Ajv from "ajv/dist/2020.js";
import { applyPatch, createTwoFilesPatch } from "diff";
import ts from "typescript";

const schema = createRequire(import.meta.url)("regpick/regpick.result.schema.json");
const valid = new Ajv().compile(schema);

function requireCheck(ok, message) {
  if (!ok) throw new Error(message);
}

function localTarget(file) {
  const segments = file.split("/");
  let target = process.cwd();
  for (const segment of segments) {
    requireCheck(
      segment &&
        !/^(?:\.{1,2}|\.git|\.regpick|node_modules)$/i.test(segment) &&
        !/[\\:]/.test(segment) &&
        ![...segment].some((char) => char.charCodeAt(0) < 32),
      "Expected a project-relative preview path.",
    );
    target = path.join(target, segment);
    const stat = lstatSync(target, { throwIfNoEntry: false });
    requireCheck(!stat?.isSymbolicLink(), "Cannot check a symlinked target.");
  }
  return target;
}

// Recreate the diff to reject accidental patch relocation and mismatched paths.
// This cannot see edits outside a hunk. The CLI's --expect-plan still guards writes.
function proposedFile(file, target) {
  const create = file.action === "create";
  const stat = lstatSync(target, { throwIfNoEntry: false });
  requireCheck(create ? !stat : stat?.isFile(), "The target changed. Generate a fresh preview.");
  requireCheck(typeof file.diff === "string", "A patch is unavailable. Use --diff --json.");
  const old = create ? "" : readFileSync(target, "utf8");
  const next = applyPatch(old, file.diff, { autoConvertLineEndings: false });
  requireCheck(
    typeof next === "string" &&
      createTwoFilesPatch(
        create ? "/dev/null" : "a/" + file.path,
        "b/" + file.path,
        old,
        next,
        undefined,
        undefined,
        { context: 3, timeout: 1000 },
      ) === file.diff,
    "The patch did not match. Generate a fresh preview.",
  );
  return next;
}

export function previewTypes(plan, config = "tsconfig.json") {
  requireCheck(
    valid(plan) &&
      (plan.command === "add" || plan.command === "update") &&
      (plan.status === "preview" || plan.status === "updates_available") &&
      !plan.reason,
    "Expected an add or update preview with proposed writes.",
  );
  requireCheck(!plan.skipped.length, "Review skipped files first.");
  requireCheck(
    !plan.packages.dependencies.length && !plan.packages.devDependencies.length,
    "The plan requires package changes. Review and prepare dependencies first.",
  );
  const files = plan.components.flatMap((component) => component.files.details);
  requireCheck(!files.some((file) => file.action === "conflict"), "Resolve file conflicts first.");
  const project = ts.getParsedCommandLineOfConfigFile(
    path.resolve(config),
    { noEmit: true, noCheck: false, traceResolution: false },
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: () => {
        throw new Error("Cannot read the TypeScript configuration.");
      },
    },
  );
  requireCheck(
    project && !project.projectReferences?.length,
    "Choose one TypeScript project without references.",
  );
  // A new component can be the first file under an include glob (TS18003).
  const configErrors = project.errors.filter((error) => error.code !== 18003);
  requireCheck(!configErrors.length, "Check the TypeScript configuration with tsc --noEmit.");
  const host = ts.createCompilerHost(project.options);
  const key = (name) => host.getCanonicalFileName(path.resolve(name));
  const sources = new Map(),
    directories = new Set(),
    roots = new Set(project.fileNames);
  let styles = 0;
  for (const file of files) {
    if (!["create", "merge", "replace"].includes(file.action)) continue;
    const target = localTarget(file.path);
    if (/\.css$/i.test(target)) {
      styles++;
      continue;
    }
    requireCheck(
      /\.(?:[cm]?ts|tsx)$/i.test(target),
      "Only TypeScript plans with optional CSS files are supported.",
    );
    requireCheck(!sources.has(key(target)), "Duplicate preview target.");
    sources.set(key(target), proposedFile(file, target));
    roots.add(target);
    for (let dir = path.dirname(target); dir !== path.dirname(dir); dir = path.dirname(dir))
      directories.add(key(dir));
  }
  requireCheck(sources.size, "No TypeScript writes to check.");
  const { readFile, fileExists, directoryExists } = host;
  host.readFile = (name) => sources.get(key(name)) ?? readFile(name);
  host.fileExists = (name) => sources.has(key(name)) || fileExists(name);
  host.directoryExists = (name) => directories.has(key(name)) || directoryExists(name);
  host.writeFile = host.createDirectory = () => {
    throw new Error("Unexpected TypeScript write.");
  };
  const program = ts.createProgram([...roots], project.options, host);
  for (const [name, content] of sources) {
    const seen = program.getSourceFile(name)?.text;
    requireCheck(
      seen === content || seen === content.replace(/^\uFEFF/, ""),
      "TypeScript did not read a proposed file.",
    );
  }
  const diagnostics = ts.getPreEmitDiagnostics(program);
  return { checked: sources.size, styles, diagnostics };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    let json = "";
    process.stdin.setEncoding("utf8");
    for await (const chunk of process.stdin) json += chunk;
    const { checked, styles, diagnostics } = previewTypes(JSON.parse(json), process.argv[2]);
    console.log(
      "Proposed TypeScript files checked in memory: " +
        checked +
        ". CSS files outside this check: " +
        styles +
        ".",
    );
    if (diagnostics.length) {
      // Keep local paths and diagnostics out of the cross-project summary.
      console.error(ts.formatDiagnostics(diagnostics, ts.createCompilerHost({})));
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(
      "TypeScript check incomplete. " +
        (error instanceof SyntaxError ? "Expected a JSON preview." : error.message),
    );
    process.exitCode = 2;
  }
}
