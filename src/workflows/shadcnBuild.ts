import path from "node:path";
import { Effect, Result } from "effect";
import { ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import { decodeUtf8, parseJsonText } from "@/core/text.js";
import type { PackIntent, ValidateIntent } from "@/domain/models/intent.js";
import type { RegistryItem } from "@/domain/models/registry.js";
import type { ValidationResult } from "@/domain/models/results.js";
import { isStatePath } from "@/domain/models/state.js";
import { itemPattern, namespacePattern } from "@/domain/namespaces.js";
import { isGitMetadata } from "@/domain/pathPolicy.js";
import { normalizeItem, referenceKeys, unsupportedOperations } from "@/domain/registryModel.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { countLabel } from "@/interfaces/terminal.js";
import { type BuildEntry, checkBuild } from "@/registry/shadcn/build.js";
import { object } from "@/registry/shadcn/config.js";
import { checkShadcnFormat } from "@/registry/shadcn/format.js";

const invalid = (message: string) => new ValidationError({ message });
const read = (dir: string, file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const target = yield* fs.inspectPath(path.join(dir, file));
    if (!target.exists || !target.regular || target.resolved !== path.join(dir, file))
      return yield* invalid("Expected a regular " + file + " in the build directory.");
    const bytes = yield* fs.readFile(target.resolved);
    return yield* Effect.try({
      try: () => parseJsonText(decodeUtf8(bytes)),
      catch: () => invalid("Expected valid UTF-8 JSON in " + file + "."),
    });
  });

function scope(name: unknown, override?: string) {
  if (override) return override;
  if (typeof name !== "string") return "";
  if (name === "shadcn/ui") return "@shadcn";
  return name.startsWith("@") ? name : "@" + name;
}

function mismatch(index: Record<string, unknown>, item: Record<string, unknown>) {
  if (index.name !== item.name || index.type !== item.type) return "name or type";
  for (const key of ["dependencies", "devDependencies", "registryDependencies"]) {
    if (!Array.isArray(index[key])) continue;
    const values = Array.isArray(item[key]) ? item[key] : [];
    if (JSON.stringify([...index[key]].sort()) !== JSON.stringify([...values].sort())) return key;
  }
  if (Array.isArray(index.files)) {
    // Older shadcn catalogs keep registry/<style>/ in the index only.
    // Compare the entire remaining path, type and destination, not just the basename.
    const paths = (files: unknown[], stripStyle = false) =>
      files
        .map((f) => {
          if (!object(f) || typeof f.path !== "string") return "";
          const path = stripStyle
            ? f.path.replace(/^registry\/[\w-][\w.-]*\/(?=(?:ui|hooks|lib|components)\/)/, "")
            : f.path;
          return JSON.stringify([path, f.type, f.target || undefined]);
        })
        .sort();
    const built = JSON.stringify(paths(Array.isArray(item.files) ? item.files : []));
    if (
      JSON.stringify(paths(index.files)) !== built &&
      JSON.stringify(paths(index.files, true)) !== built
    )
      return "files";
  }
  if (unsupportedOperations(index).join() !== unsupportedOperations(item).join())
    return "registry operations";
}

const loadEntry = (
  dir: string,
  registry: string,
  entry: Record<string, unknown> & { name: string },
) =>
  Effect.gen(function* () {
    const file = entry.name + ".json";
    const name = registry + "/" + entry.name;
    const document = yield* Effect.result(read(dir, file));
    if (Result.isFailure(document)) return { name, problem: document.failure.message };
    const value = document.success;
    if (!object(value)) return { name, problem: "Expected a registry item in " + file + "." };
    const validation = checkShadcnFormat(file, value);
    const first = validation.issues[0];
    if (validation.schema !== "registry-item" || first)
      return {
        name,
        problem:
          "Invalid item in " +
          file +
          (first?.code === "schema_violation" ? " at " + first.path + " " + first.message : "."),
      };
    if (
      [entry, value].some(
        (item) => !("files" in item) && referenceKeys.some((key) => Object.hasOwn(item, key)),
      )
    )
      return { name, problem: "Use a built item instead of a reference in " + file + "." };
    const field = mismatch(entry, value);
    if (field)
      return {
        name,
        problem:
          "Mismatch between " + file + " and registry.json (" + field + "). Rebuild the registry.",
      };
    // shadcn build omits files for dependency-only items. Normalize those
    // to an empty list in the candidate. Never dereference a source or URL.
    if (
      Array.isArray(value.files) &&
      value.files.some((f) => !object(f) || typeof f.content !== "string" || "url" in f)
    )
      return {
        name,
        problem: "Expected inline file content in " + file + ". Run shadcn build first.",
      };
    const result = yield* Effect.result(
      normalizeItem({ ...value, name }, { type: "shadcn", originalSource: name }),
    );
    if (Result.isFailure(result))
      return { name, problem: "Invalid registry item in " + file + "." };
    const item = result.success;
    if (
      !item.files.length &&
      !item.registryDependencies.length &&
      !item.dependencies.length &&
      !item.devDependencies.length &&
      !item.sourceMeta.unsupported?.length
    )
      return { name, problem: "Missing files or dependencies in " + file + "." };
    return { name, item };
  });

// Serialize only fields used by the installer. Preserve array order and file
// contents, but discard build-machine paths, arbitrary metadata and key order.
function candidateItem(item: RegistryItem) {
  const {
    name,
    type,
    version,
    title,
    description,
    dependencies,
    devDependencies,
    registryDependencies,
    files,
  } = item;
  return {
    name: name.split("/")[1],
    type,
    version,
    title,
    description,
    dependencies,
    devDependencies,
    registryDependencies,
    files: files.map(({ path, type, target, content }) => ({ path, type, target, content })),
  };
}

export const inspectBuild = ({
  source,
  flags: { cwd, registry: override, components },
}: ValidateIntent | PackIntent) =>
  Effect.gen(function* () {
    if (/^[a-z][\w+.-]*:\/\//i.test(source) || /^[/\\]{2}/.test(source))
      return yield* invalid("Expected a local shadcn build directory.");
    const fs = yield* FileSystemPort;
    const target = yield* fs.inspectPath(path.resolve(cwd, source));
    if (!target.exists || !(yield* fs.stat(target.resolved)).isDirectory())
      return yield* invalid("Expected a local directory produced by shadcn build.");
    const dir = target.resolved;
    const index = yield* read(dir, "registry.json");
    if (!object(index) || !Array.isArray(index.items) || !index.items.length)
      return yield* invalid("Expected a non-empty registry.json index in the build directory.");
    const schema = checkShadcnFormat("registry.json", index);
    const first = schema.issues[0];
    if (first?.code === "schema_violation")
      return yield* invalid("Invalid registry.json at " + first.path + " " + first.message);
    if (
      (Array.isArray(index.include) && index.include.length) ||
      (object(index.pagination) &&
        (index.pagination.offset !== 0 ||
          index.pagination.total !== index.items.length ||
          index.pagination.hasMore))
    )
      return yield* invalid("Use a complete shadcn build without includes or pagination.");
    if (index.items.length > 2000) return yield* invalid("Registry graph exceeds 2000 items.");
    const registry = scope(index.name, override);
    if (!namespacePattern.test(registry))
      return yield* invalid("Select the build namespace with --registry @namespace.");
    const byName = new Map<string, Record<string, unknown> & { name: string }>();
    const seen = new Set<string>(["registry"]);
    for (const [i, entry] of index.items.entries()) {
      if (!object(entry) || typeof entry.name !== "string" || !itemPattern.test(entry.name))
        return yield* invalid("Invalid registry item name at items[" + i + "].");
      if (seen.has(entry.name.toLowerCase()))
        return yield* invalid("Duplicate or reserved registry name: " + entry.name + ".");
      seen.add(entry.name.toLowerCase());
      byName.set(entry.name, { ...entry, name: entry.name });
    }
    const selection = new Set<string>();
    for (const name of components ?? []) {
      const local = name.startsWith(registry + "/") ? name.slice(registry.length + 1) : name;
      if (!byName.has(local))
        return yield* invalid("Unknown item in " + registry + ": " + name + ".");
      selection.add(registry + "/" + local);
    }
    const entries: BuildEntry[] = yield* Effect.forEach(
      [...byName.keys()].sort(),
      (name) => loadEntry(dir, registry, byName.get(name)!),
      { concurrency: 8 },
    );
    const { included, issues, build } = checkBuild(
      entries,
      registry,
      selection.size ? selection : undefined,
    );
    const items = entries.flatMap((entry) =>
      "item" in entry && included.has(entry.name) ? [entry.item] : [],
    );
    const content = issues.length
      ? undefined
      : JSON.stringify(
          {
            regpickRegistry: registry,
            items: items.map(candidateItem),
          },
          null,
          2,
        ) + "\n";
    const result = {
      command: "validate",
      source,
      format: "shadcn",
      status: issues.length ? "issues_found" : "ok",
      componentCount: included.size,
      fileCount: items.reduce((count, item) => count + item.files.length, 0),
      build: { ...build, ...(content && { candidateId: computeHash(content) }) },
      issues,
    } satisfies ValidationResult;
    return { dir, seen, result, content };
  });

export const packBuild = (intent: PackIntent) =>
  Effect.gen(function* () {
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
    const { cwd, force } = intent.flags;
    const output = path.resolve(cwd, intent.output);
    const fs = yield* FileSystemPort;
    const file = yield* fs.inspectPath(output);
    const relative = path.relative(cwd, output);
    const resolved = path.relative((yield* fs.inspectPath(cwd)).resolved, file.resolved);
    if (
      !output.endsWith(".json") ||
      /^(?:package|package-lock|components|[jt]sconfig)\.json$/i.test(path.basename(output)) ||
      isStatePath(path.basename(output)) ||
      [relative, resolved].some(
        (p) => isStatePath(p) || isGitMetadata(p) || /(?:^|[\\/])\.regpick[\\/]bases[\\/]/i.test(p),
      ) ||
      (path.dirname(file.resolved) === dir &&
        seen.has(path.basename(file.resolved, ".json").toLowerCase()))
    )
      return yield* invalid(
        "Choose a separate .json candidate outside the build inputs, project state and configuration.",
      );
    if (file.exists && (!force || !file.regular))
      return yield* invalid(
        "Choose a new candidate file or use --force to replace a regular file.",
      );
    // Publish complete bytes only. Even with --force a concurrent edit or
    // newly created file must survive the review and write window.
    const expectedHash = file.exists ? computeHash(yield* fs.readFile(file.resolved)) : null;
    yield* fs.ensureDir(path.dirname(file.resolved));
    yield* fs.writeFile(file.resolved, content, { expectedHash });
    const prompt = yield* PromptPort;
    yield* prompt.success("Packed " + countLabel(result.componentCount, "item") + " to " + output);
    if (result.build.checked < result.build.total)
      yield* prompt.info(
        "Selected " +
          result.build.checked +
          " of " +
          result.build.total +
          " registry items including dependencies.",
      );
    yield* prompt.info("Candidate SHA-256: " + result.build.candidateId);
    if (result.build.externalDependencies.length)
      yield* prompt.info(
        "External dependencies are not included: " + result.build.externalDependencies.join(", "),
      );
  });
