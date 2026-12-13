import { cp, readFile, readdir, rm, writeFile } from "node:fs/promises";

const base = "/regpick/docs";
const site = "https://akariworks.dev";
const output = "worker-dist" + base;

// Astro handles generated URLs. Scope root-relative links authored in Markdown
// and custom components too, without modifying code samples or external URLs.
for (const file of await readdir("dist", { recursive: true })) {
  if (!file.endsWith(".html")) continue;
  const path = "dist/" + file;
  const html = (await readFile(path, "utf8"))
    .replace(/(\s(?:href|src|data-archive)=")\/(?!\/)/g, (match, prefix, offset, text) =>
      text.startsWith(base + "/", offset + prefix.length) ? match : prefix + base + "/")
    .replaceAll(site + "/releases/", site + base + "/releases/");
  await writeFile(path, html);
}

await rm("worker-dist", { recursive: true, force: true });
await cp("dist", output, { recursive: true });
