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
import { fileURLToPath } from "node:url";
import { benchmarkWorkspace } from "./benchmark-workspace.mjs";
import { execa } from "execa";

const { values } = parseArgs({
  options: {
    local: { type: "boolean" },
    workspace: { type: "boolean" },
    pnpm: { type: "boolean" },
    json: { type: "boolean" },
    "max-regression": { type: "string" },
    "max-rss-regression": { type: "string" },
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

assert.ok(!values.pnpm || values.workspace, "--pnpm requires --workspace");
const baseline = values.compare && path.resolve(values.compare);
assert.ok(!baseline || values.local, "Use --compare with --local for identical project snapshots");
const limits = new Map();
for (const [option, metric] of [
  ["max-regression", "ms"],
  ["max-rss-regression", "peakMiB"],
]) {
  if (values[option] === undefined) continue;
  const percent = Number(values[option]);
  assert.ok(
    values[option].trim() && Number.isFinite(percent) && percent >= 0,
    "Invalid --" + option,
  );
  assert.ok(
    baseline && runs >= 3,
    "Regression limits require --compare, --local and at least three runs",
  );
  limits.set(metric, percent);
}
const rows = [];
const regressions = [];
const preload = fileURLToPath(new URL("./benchmark-rss.cjs", import.meta.url));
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

async function measure(label, cwd, args, expected, { repetitions = runs, verify } = {}) {
  const samples = () => ({ ms: [], peakMiB: [] });
  const planIds = new Map();
  const current = samples();
  const previous = samples();
  requests = 0;
  async function sample(entry, timings) {
    const start = performance.now();
    const result = await execa(process.execPath, ["--require", preload, entry, ...args, "--json"], {
      cwd,
      env: { REGPICK_CACHE_DIR: path.join(root, "cache") },
      reject: false,
      timeout: 180000,
    });
    timings.ms.push(performance.now() - start);
    assert.equal(
      result.exitCode,
      expected === "updates_available" ? 1 : 0,
      result.stderr || result.stdout.slice(0, 200),
    );
    const peak = Number(result.stderr.match(/^REGPICK_MAX_RSS=(\d+)$/m)?.[1]);
    assert.ok(peak > 0, "Missing CLI peak memory");
    timings.peakMiB.push(peak / 1024);
    const output = JSON.parse(result.stdout);
    assert.equal(output.status, expected);
    if (expected === "version") {
      assert.ok(output.version);
      delete output.version;
    } else assert.equal(output.componentCount ?? output.components.length, size);
    verify?.(output);
    // Each CLI binds approvals to its own inputs. Compare plan contents across
    // versions and require the exact digest to repeat within each version.
    if (expected === "updates_available" || Object.hasOwn(output, "planId")) {
      assert.match(output.planId, /^[0-9a-f]{64}$/, label);
      if (planIds.has(entry)) assert.equal(output.planId, planIds.get(entry), label);
      planIds.set(entry, output.planId);
      output.planId = "<verified>";
    }
    return output;
  }
  for (let i = 0; i < repetitions; i++) {
    // Alternate execution order to limit filesystem warmup bias.
    const before = baseline && i % 2 === 0 ? await sample(baseline, previous) : undefined;
    const output = await sample(bin, current);
    if (baseline)
      assert.deepStrictEqual(output, before ?? (await sample(baseline, previous)), label);
  }
  const summarize = (data) => ({
    ms: +median(data.ms).toFixed(2),
    peakMiB: +median(data.peakMiB).toFixed(2),
  });
  const row = { label, runs: repetitions, ...summarize(current), requests: requests / repetitions };
  if (baseline) {
    row.baseline = summarize(previous);
    for (const [metric, percent] of limits)
      if (row[metric] > row.baseline[metric] * (1 + percent / 100))
        regressions.push(
          label +
            " exceeded " +
            metric +
            " budget by comparison with baseline (allowed +" +
            percent +
            "%)",
        );
  }
  rows.push(row);
  if (!values.json)
    console.log(
      label.padEnd(30),
      row.ms,
      "ms",
      row.peakMiB,
      "MiB",
      row.requests,
      "requests/run",
      baseline ? "baseline " + row.baseline.ms + " ms, " + row.baseline.peakMiB + " MiB" : "",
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
    JSON.stringify({ lockfileVersion: 5, components }),
  );
  await writeFile(path.join(installed, "registry.json"), inline.replaceAll("first", "next"));
  if (!values.json)
    console.log(
      `Node ${process.version} on ${process.platform}, ${size} components, median of ${runs} runs${values.local ? ", local only" : `, ${latency} ms simulated HTTP latency`}`,
    );
  await measure("CLI startup", empty, ["--version"], "version");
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
  if (values.workspace) await benchmarkWorkspace(root, size, measure, values.pnpm);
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
      { repetitions: 1 },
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
  if (values.json)
    console.log(
      JSON.stringify({
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        workspace: values.pnpm ? "pnpm" : values.workspace ? "nested" : "none",
        latencyMs: values.local ? null : latency,
        limits: Object.fromEntries(limits),
        size,
        runs,
        rows,
        regressions,
      }),
    );
  if (regressions.length) {
    console.error(regressions.join("\n"));
    process.exitCode = 1;
  }
} finally {
  server.close();
  server.closeAllConnections();
  await rm(root, { force: true, recursive: true, maxRetries: 3 });
}
