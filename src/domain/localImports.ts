import { posix } from "node:path";

// Use the same destination candidates for a packed source, a built catalog
// and a consumer. A JavaScript specifier can refer to TypeScript source.
const extensions = [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs", ".d.ts"];
export function moduleCandidates(file: string) {
  const stem = file.replace(/\.(?:jsx?|[cm]js)$/, "");
  if (stem !== file) {
    const suffixes = file.endsWith(".mjs")
      ? [".mts"]
      : file.endsWith(".cjs")
        ? [".cts"]
        : [".ts", ".tsx", ".jsx"];
    return [file, ...suffixes.map((extension) => stem + extension)];
  }
  if (/\.[cm]?tsx?$/.test(file)) return [file];
  return [file, ...extensions.flatMap((ext) => [file + ext, file + "/index" + ext])];
}

export function relativeModule(from: string, value: string) {
  if (!value.startsWith("./") && !value.startsWith("../")) return;
  if (/[?#\\]/.test(value) || value.includes("\0")) return;
  return posix.join(posix.dirname(from), value);
}

export const isModule = (file: string) => /\.[cm]?[jt]sx?$/i.test(file);

// A registry cannot infer the bundler's handling of arbitrary extensions.
export const isCodeImport = (file: string) => !posix.extname(file) || isModule(file);

export function missingImport(
  ref: { component: string; file: string; specifier: string },
  providers: ReadonlySet<string>,
) {
  if (providers.size > 1)
    return {
      ...ref,
      code: "ambiguous_import" as const,
      message: "Multiple possible providers: " + [...providers].join(", ") + ".",
    };
  const [dependency] = providers;
  return {
    ...ref,
    code: "missing_import" as const,
    ...(dependency && { dependency }),
    message: dependency
      ? "Add " + dependency + " to registryDependencies of " + ref.component + "."
      : "No file provides this import. Check the target or declare the missing registry dependency.",
  };
}
