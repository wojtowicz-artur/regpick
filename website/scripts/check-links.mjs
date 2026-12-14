import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "parse5";

const dist = new URL("../dist/", import.meta.url);
const base = process.env.AKARI_DOCS ? "/regpick/" : "/";
const origin = process.env.AKARI_DOCS ? "https://akariworks.dev" : "https://regpick.vercel.app";
const files = new Set(
  (await readdir(dist, { recursive: true })).map((file) => file.split(path.sep).join("/")),
);
const pages = new Map();

function collect(node, ids, links) {
  for (const { name, value } of node.attrs ?? []) {
    if (name === "id") ids.add(value);
    if (node.tagName === "a" && name === "href") links.add(value);
  }
  for (const child of node.childNodes ?? []) collect(child, ids, links);
}

for (const file of files) {
  if (!file.endsWith(".html")) continue;
  const ids = new Set();
  const links = new Set();
  collect(parse(await readFile(new URL(file, dist), "utf8")), ids, links);
  pages.set(file, { ids, links });
}

if (!pages.has("index.html")) throw new Error("Missing documentation homepage");
let checked = 0;
const broken = [];
for (const [file, { links }] of pages) {
  for (const href of links) {
    const url = new URL(href, new URL(base + file, origin));
    if (url.origin !== origin) continue;
    // These routes are served by the catalog and the other docs Worker.
    if (process.env.AKARI_DOCS && href.startsWith(origin + "/") && ["/", "/core/", "/reserve/", "/reserve/docs/"].includes(url.pathname)) continue;
    checked++;
    if (!url.pathname.startsWith(base)) {
      broken.push(`${file} → ${href}`);
      continue;
    }
    const pathname = decodeURIComponent(url.pathname.slice(base.length));
    const target = path.posix.extname(pathname)
      ? pathname
      : path.posix.join(pathname, "index.html");
    const id = decodeURIComponent(url.hash.slice(1));
    if (!files.has(target) || (id && pages.has(target) && !pages.get(target).ids.has(id))) {
      broken.push(`${file} → ${href}`);
    }
  }
}

if (broken.length) throw new Error(`Broken documentation links\n${broken.join("\n")}`);
console.log(`Checked ${checked} local links on ${pages.size} documentation pages.`);

for (const file of files) {
  if (!file.startsWith("releases/") || !file.endsWith(".tgz")) continue;
  const digest = createHash("sha256").update(await readFile(new URL(file, dist))).digest("hex");
  const checksum = await readFile(new URL(`${file}.sha256`, dist), "utf8");
  if (checksum.trim() !== `${digest}  ${path.basename(file)}`) {
    throw new Error(`Invalid release checksum for ${file}`);
  }
  console.log(`Verified SHA-256 for ${file}.`);
}
