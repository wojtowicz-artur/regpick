import { Effect } from "effect";
import path from "node:path";
import { ValidationError } from "@/core/errors.js";
import { decodeUtf8 } from "@/core/text.js";
import type { PackIntent } from "@/domain/models/intent.js";
import { isStatePath } from "@/domain/models/state.js";
import { FileSystemPort } from "@/execution/fs/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { countLabel } from "@/interfaces/terminal.js";

export const packWorkflow = ({ flags, source, output }: PackIntent) =>
  Effect.gen(function* () {
    const fs = yield* FileSystemPort;
    const prompt = yield* PromptPort;
    const sourcePath = path.resolve(flags.cwd, source);
    const outputPath = path.resolve(flags.cwd, output);
    const manifestDir = path.dirname(outputPath);
    if (
      !outputPath.endsWith(".json") ||
      isStatePath(path.basename(outputPath)) ||
      isStatePath(path.relative(flags.cwd, outputPath))
    ) {
      return yield* new ValidationError({
        message: "Choose a .json registry manifest as the output.",
      });
    }
    const stat = yield* fs.stat(sourcePath);
    if (!stat.isDirectory()) {
      return yield* new ValidationError({ message: `Expected a source directory: ${sourcePath}` });
    }
    if (!flags.force && (yield* fs.pathExists(outputPath))) {
      return yield* new ValidationError({
        message: `Manifest already exists: ${outputPath}. Use --force to replace it.`,
      });
    }

    const names = new Set<string>();
    const items = [];
    const files = (yield* fs.readdir(sourcePath)).filter((file) => /\.tsx?$/.test(file)).sort();
    const { buildRegistryItemFromFile } = yield* Effect.promise(
      () => import("@/domain/packCore.js"),
    );
    for (const file of files) {
      const fullPath = path.join(sourcePath, file);
      if (!(yield* fs.stat(fullPath)).isFile()) continue;
      const rawContent = yield* fs.readFile(fullPath);
      const content = yield* Effect.try({
        try: () => decodeUtf8(rawContent),
        catch: () => new ValidationError({ message: `Expected valid UTF-8 text in ${fullPath}.` }),
      });
      const item = yield* Effect.try({
        try: () => buildRegistryItemFromFile({ path: fullPath, content, manifestDir }),
        catch: (cause) =>
          new ValidationError({
            message: `Cannot read imports in ${fullPath}: ${String(cause)}`,
            cause,
          }),
      });
      if (names.has(item.name)) {
        return yield* new ValidationError({
          message: `Multiple source files share the component name "${item.name}".`,
        });
      }
      names.add(item.name);
      items.push(item);
    }
    if (!items.length)
      return yield* new ValidationError({ message: "No .ts or .tsx files found to pack." });

    yield* fs.ensureDir(manifestDir);
    yield* fs.writeJson(
      outputPath,
      {
        name: "Packed Registry",
        description: "Auto-generated registry",
        items,
      },
      { exclusive: !flags.force },
    );
    yield* prompt.success(`Packed ${countLabel(items.length, "item")} to ${outputPath}`);
  });
