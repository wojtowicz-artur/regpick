// Run after npm run build. This measures the built CLI entry, including
// startup and parsing, against synthetic sources on the local machine.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { execa } from "execa";

const { values } = parseArgs({
  options: {
    local: { type: "boolean" },
    compare: { type: "string" },
    size: { type: "string", default: "1000" },
    runs: { type: "string", default: "3" },
    latency: { type: "string", default: "20" },
  },
});
const size = Number(values.size);
const runs = Number(values.runs);
const latency = Number(values.latency);
assert.ok(Number.isSafeInteger(size) && size > 0, "Expected a positive --size");
assert.ok(Number.isSafeInteger(runs) && runs > 0, "Expected a positive --runs");
assert.ok(Number.isSafeInteger(latency) && latency >= 0, "Expected non-negative --latency");

const baseline = values.compare && path.resolve(values.compare);
assert.ok(!baseline || values.local, "Use --compare with --local for identical project snapshots");
const bin = path.resolve("bin/regpick.js");
const root = await mkdtemp(path.join(tmpdir(), "regpick-bench-"));
const empty = path.join(root, "empty");
const installed = path.join(root, "installed");
const content = (name) => `export const ${name} = "first";\n`;
const items = Array.from({ length: size }, (_, i) => {
  const name = "item" + i;
  return {
    name,
    registryDependencies: i % 5 ? ["item" + (i - 1)] : [],
    files: [{ path: name + ".ts", target: name + ".ts", content: content(name) }],
  };
});
const inline = JSON.stringify({ items });
const separate = JSON.stringify({
  items: items.map((item) => ({
    ...item,
    files: item.files.map(({ path, target }) => ({ path, target })),
  })),
});
let requests = 0;
const server = createServer((request, response) => {
  requests++;
  response.setHeader("cache-control", "max-age=3600");
  const name = request.url.slice(1);
  const data =
    name === "inline.json"
      ? inline
      : name === "separate.json"
        ? separate
        : content(name.slice(0, -3));
  setTimeout(() => response.end(data), latency);
});

function median(times) {
  times.sort((a, b) => a - b);
  return (times[Math.floor((times.length - 1) / 2)] + times[Math.floor(times.length / 2)]) / 2;
}

async function measure(label, cwd, args, expected, repetitions = runs) {
  const times = [];
  const previous = [];
  requests = 0;
  async function sample(entry, timings) {
    const start = performance.now();
    const result = await execa(process.execPath, [entry, ...args, "--json"], {
      cwd,
      env: { REGPICK_CACHE_DIR: path.join(root, "cache") },
      reject: false,
      timeout: 180000,
    });
    timings.push(Math.round(performance.now() - start));
    assert.equal(
      result.exitCode,
      expected === "updates_available" ? 1 : 0,
      result.stderr || result.stdout.slice(0, 200),
    );
    const output = JSON.parse(result.stdout);
    assert.equal(output.status, expected);
    assert.equal(output.componentCount ?? output.components.length, size);
    return output;
  }
  for (let i = 0; i < repetitions; i++) {
    // Alternate execution order to limit filesystem warmup bias.
    const before = baseline && i % 2 === 0 ? await sample(baseline, previous) : undefined;
    const current = await sample(bin, times);
    if (baseline)
      assert.deepStrictEqual(current, before ?? (await sample(baseline, previous)), label);
  }
  const comparison = baseline ? `   baseline ${median(previous)} ms, JSON identical` : "";
  console.log(
    `${label.padEnd(27)} ${String(median(times)).padStart(6)} ms   ${requests / repetitions} HTTP requests/run${comparison}`,
  );
}

try {
  await mkdir(empty);
  await mkdir(installed);
  await writeFile(path.join(empty, "registry.json"), inline);
  const components = {};
  for (const { name, files, registryDependencies } of items) {
    const file = files[0];
    await writeFile(path.join(installed, file.path), file.content);
    components[name] = {
      name,
      source: "registry.json",
      installedAt: "before",
      registryDependencies,
      files: [{ path: file.target, hash: createHash("sha256").update(file.content).digest("hex") }],
    };
  }
  await writeFile(
    path.join(installed, "regpick.lock.json"),
    JSON.stringify({ lockfileVersion: 3, components }),
  );
  await writeFile(path.join(installed, "registry.json"), inline.replaceAll("first", "next"));
  console.log(
    `Node ${process.version} on ${process.platform}, ${size} components, median of ${runs} runs${values.local ? ", local only" : `, ${latency} ms simulated HTTP latency`}`,
  );
  await measure("list (local)", empty, ["list", "registry.json"], "ok");
  await measure(
    "add --dry-run (local)",
    empty,
    ["add", "registry.json", "--all", "--dry-run"],
    "preview",
  );
  await measure("update --check (local)", installed, ["update", "--check"], "updates_available");
  await measure("doctor (local)", installed, ["doctor"], "ok");
  await measure("validate (local)", empty, ["validate", "registry.json"], "ok");
  if (!values.local) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const url = "http://127.0.0.1:" + server.address().port;
    await measure("validate (HTTP inline)", empty, ["validate", url + "/inline.json"], "ok");
    await measure("validate (HTTP split)", empty, ["validate", url + "/separate.json"], "ok");
    await measure(
      "cache fill (one run)",
      empty,
      ["validate", url + "/separate.json", "--cache"],
      "ok",
      1,
    );
    await measure(
      "validate (warm cache)",
      empty,
      ["validate", url + "/separate.json", "--cache"],
      "ok",
    );
    await measure(
      "validate (offline)",
      empty,
      ["validate", url + "/separate.json", "--offline"],
      "ok",
    );
  }
} finally {
  server.close();
  server.closeAllConnections();
  await rm(root, { force: true, recursive: true, maxRetries: 3 });
}
