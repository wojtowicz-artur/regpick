import { Effect } from "effect";
import path from "node:path";
import { registryGraph } from "@/domain/registryGraph.js";
import { ValidationError } from "@/core/errors.js";
import { decodeUtf8 } from "@/core/text.js";
import type { PackIntent } from "@/domain/models/intent.js";
import { isStatePath } from "@/domain/models/state.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { isGitMetadata } from "@/domain/pathPolicy.js";
import { computeHash } from "@/core/hash.js";

const invalid = (message: string) => new ValidationError({ message });

const nativeManifest = Effect.fnUntraced(function* (sourcePath: string, manifestDir: string) {
  const fs = yield* FileSystemPort;
  const stat = yield* fs.stat(sourcePath);
  if (!stat.isDirectory()) {
    return yield* new ValidationError({ message: `Expected a source directory: ${sourcePath}` });
  }
  const names = new Set<string>();
  const items = [];
  const siblings = new Map<string, string>();
  const files = (yield* fs.readdir(sourcePath)).filter((file) => /\.tsx?$/.test(file)).sort();
  const { buildRegistryItemFromFile } = yield* Effect.promise(() => import("@/domain/packCore.js"));
  for (const file of files) {
    const fullPath = path.join(sourcePath, file);
    if (!(yield* fs.stat(fullPath)).isFile()) continue;
    const name = path.basename(file, path.extname(file));
    if (names.has(name))
      return yield* new ValidationError({
        message: `Multiple source files share the component name "${name}".`,
      });
    names.add(name);
    siblings.set(file, name);
  }
  for (const file of siblings.keys()) {
    const fullPath = path.join(sourcePath, file);
    const rawContent = yield* fs.readFile(fullPath);
    const content = yield* Effect.try({
      try: () => decodeUtf8(rawContent),
      catch: () => new ValidationError({ message: `Expected valid UTF-8 text in ${fullPath}.` }),
    });
    const item = yield* Effect.try({
      try: () => buildRegistryItemFromFile({ path: fullPath, content, manifestDir }, siblings),
      catch: (cause) =>
        new ValidationError({
          message: `Cannot read imports in ${fullPath}: ${String(cause)}`,
          cause,
        }),
    });
    items.push(item);
  }
  if (!items.length)
    return yield* new ValidationError({ message: "No .ts or .tsx files found to pack." });

  const { cycle } = registryGraph(items, items);
  if (cycle)
    return yield* new ValidationError({
      message: "Cyclic registry dependency detected: " + cycle.join(" -> "),
    });

  return {
    count: items.length,
    build: undefined,
    content: JSON.stringify(
      { name: "Packed Registry", description: "Auto-generated registry", items },
      null,
      2,
    ),
  };
});

const shadcnManifest = Effect.fnUntraced(function* (intent: PackIntent, output: string) {
  const { inspectBuild } = yield* Effect.promise(() => import("./shadcnBuild.js"));
  const { dir, seen, result, content } = yield* inspectBuild(intent);
  if (!content) {
    const issue = result.issues[0];
    return yield* invalid(
      issue.component +
        ": " +
        issue.message +
        " Run validate on the build directory with --format shadcn for details.",
    );
  }
  if (path.dirname(output) === dir && seen.has(path.basename(output, ".json").toLowerCase()))
    return yield* invalid("Choose a separate .json candidate outside the build inputs.");
  return { count: result.componentCount, build: result.build, content };
});

function protectedOutput(file: string) {
  return (
    isGitMetadata(file) ||
    isStatePath(path.basename(file)) ||
    /(?:^|[\\/])\.regpick[\\/]bases[\\/]/i.test(file) ||
    /^(?:package|package-lock|npm-shrinkwrap|components|regpick(?:\.config)?|[jt]sconfig(?:\..+)?)\.json$/i.test(
      path.basename(file),
    )
  );
}

// Snapshot the output before reading the inputs. --force authorizes replacement
// of these bytes only, including when a previously absent file appears.
export const packRegistry = Effect.fnUntraced(function* (intent: PackIntent) {
  const { cwd, force, format } = intent.flags;
  const output = path.resolve(cwd, intent.output);
  const fs = yield* FileSystemPort;
  const file = yield* fs.inspectPath(output);
  if (
    !output.endsWith(".json") ||
    protectedOutput(output) ||
    protectedOutput(file.resolved) ||
    isStatePath(path.relative(cwd, output)) ||
    isStatePath(path.relative((yield* fs.inspectPath(cwd)).resolved, file.resolved))
  )
    return yield* invalid("Choose a separate .json file outside project state and configuration.");
  if (file.exists && !file.regular) return yield* invalid("Choose a regular .json output file.");
  if (file.exists && !force)
    return yield* invalid(`Manifest already exists: ${output}. Use --force to replace it.`);
  const expectedHash = file.exists ? computeHash(yield* fs.readFile(file.resolved)) : null;
  const manifest =
    format === "shadcn"
      ? yield* shadcnManifest(intent, file.resolved)
      : yield* nativeManifest(path.resolve(cwd, intent.source), path.dirname(output));
  if ((yield* fs.inspectPath(output)).resolved !== file.resolved)
    return yield* invalid("Manifest path changed while packing. Retry the command.");
  yield* fs.ensureDir(path.dirname(file.resolved));
  yield* fs.writeFile(file.resolved, manifest.content, { expectedHash });
  return { output, count: manifest.count, build: manifest.build };
});
