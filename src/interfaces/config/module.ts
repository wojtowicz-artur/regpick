import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// A second plan in the same process must see changes to config and plugin
// entry files. Native ESM imports cache by URL even with moduleCache disabled.
// Evaluate the current bytes without touching the application's module cache.
export async function readProjectModule(cwd: string, specifier: string) {
  const { createJiti } = await import("jiti");
  const loader = createJiti(path.join(cwd, "package.json"), {
    alias: {
      "regpick/plugin": fileURLToPath(import.meta.resolve("regpick/plugin")),
      regpick: fileURLToPath(import.meta.resolve("regpick")),
    },
    fsCache: false,
    moduleCache: false,
    tryNative: false,
  });
  const filename = path.isAbsolute(specifier)
    ? specifier
    : fileURLToPath(loader.esmResolve(specifier));
  const module = await loader.evalModule(await readFile(filename, "utf8"), {
    filename,
    async: true,
    forceTranspile: true,
  });
  return module && typeof module === "object" && "default" in module ? module.default : module;
}
