import path from "node:path";
import { Effect } from "effect";
import { RegistryError, ValidationError } from "@/core/errors.js";
import { computeHash } from "@/core/hash.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { parseManifest } from "@/registry/adapters/manifest.js";

// A candidate is one complete, self-contained publication artifact. References
// would let an unrelated endpoint supply different bytes under the same ID.
export const readCandidate = (cwd: string, input: string, registry: string) =>
  Effect.gen(function* () {
    if (!input.endsWith(".json") || /^[a-z][\w+.-]*:\/\//i.test(input))
      return yield* new ValidationError({ message: "--candidate requires a local JSON file." });
    const file = path.resolve(cwd, input);
    const fs = yield* FileSystemPort;
    const target = yield* fs.inspectPath(file);
    if (!target.exists || !target.regular)
      return yield* new ValidationError({ message: "Expected a regular local --candidate file." });
    const bytes = yield* fs.readFile(target.resolved);
    const raw = yield* Effect.try({
      try: () => parseManifest(bytes, input),
      catch: () => new RegistryError({ message: "Expected a valid JSON registry candidate." }),
    });
    const items = new Map<string, unknown>();
    for (const item of raw.items) {
      if (
        !item ||
        typeof item !== "object" ||
        !("name" in item) ||
        typeof item.name !== "string" ||
        !item.name.trim() ||
        !("files" in item) ||
        !Array.isArray(item.files) ||
        item.files.some(
          (file: unknown) =>
            !file ||
            typeof file !== "object" ||
            !("content" in file) ||
            typeof file.content !== "string" ||
            "url" in file,
        )
      )
        return yield* new RegistryError({
          message:
            "Use a self-contained candidate with named items and inline file content. Index references are unsupported.",
        });
      if (items.has(item.name))
        return yield* new RegistryError({
          message: "Duplicate registry candidate item " + item.name + ".",
        });
      items.set(item.name, item);
    }
    if (!items.size)
      return yield* new RegistryError({ message: "The candidate has no registry items." });
    return { id: computeHash(bytes), registry, items };
  });
