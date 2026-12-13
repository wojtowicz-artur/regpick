// Recreate the three examples shown on the preview page with the installed archive.
// The site never runs a project or contacts a registry in a visitor's browser.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);

export async function compareExamples({ cli, root }) {
  const { summarizeCandidate, reviewTable } = await import(
    pathToFileURL(createRequire(cli).resolve("regpick/review")).href
  );
  const candidate = {
    regpickRegistry: "@acme",
    items: [
      {
        name: "button",
        type: "registry:ui",
        registryDependencies: ["@shared/icon"],
        files: [{ type: "registry:ui", path: "button.tsx", content: "export const height = 40\n" }],
      },
    ],
  };
  async function check(project, size, exclude = false) {
    const cwd = join(root, project);
    const write = (file, value) => writeFile(join(cwd, file), JSON.stringify(value));
    const run = async (...args) =>
      (
        await exec(process.execPath, [cli, ...args], {
          cwd,
          timeout: 30000,
          env: {
            ...process.env,
            CI: "1",
            REGPICK_CACHE_DIR: join(root, "review-cache"),
            npm_config_offline: "true",
          },
        })
      ).stdout;
    await mkdir(cwd);
    await write("components.json", {
      aliases: { components: "@/components", utils: "@/lib/utils" },
      registries: { "@acme": "./acme-{name}.json", "@shared": "./shared-{name}.json" },
    });
    await write("tsconfig.json", { compilerOptions: { paths: { "@/*": ["src/*"] } } });
    await write("acme-button.json", candidate.items[0]);
    await write("release.json", candidate);
    await write("shared-icon.json", {
      type: "registry:ui",
      name: "icon",
      version: "1.2.0",
      files: [
        { type: "registry:ui", path: "icon.tsx", content: "export const size = " + size + "\n" },
      ],
    });
    await run("add", "@acme/button", "--yes", "--offline");
    const lock = await readFile(join(cwd, "regpick.lock.json"), "utf8");
    const doctor = JSON.parse(await run("doctor", "--json"));
    const preview = JSON.parse(
      await run(
        "update",
        "--registry",
        "@acme",
        "--candidate",
        "./release.json",
        "--merge",
        "--check",
        "--json",
        "--offline",
        ...(exclude ? ["--exclude", "@shared/icon"] : []),
      ),
    );
    assert.equal(await readFile(join(cwd, "regpick.lock.json"), "utf8"), lock);
    assert.equal(preview.reason, "no_updates");
    assert.equal(preview.externalDependencies.length, 1);
    assert.equal(preview.externalDependencies[0].name, "@shared/icon");
    const summary = summarizeCandidate(preview, doctor);
    assert.equal(summary.outcome, "current");
    assert.equal(summary.doctor.status, "ok");
    return summary;
  }

  const store = await check("store", 16);
  const { id, revision } = store.externalDependencies[0];
  const options = [];
  for (const [mode, size] of [
    ["different", 24],
    ["same", 16],
    ["retained", null],
  ]) {
    const dashboard = await check(mode, size ?? 24, size === null);
    assert.equal(dashboard.candidateId, store.candidateId);
    assert.equal(dashboard.externalDependencies[0].id, id);
    const report = reviewTable(
      [
        { project: "Store", owner: "UI", summary: store },
        { project: "Dashboard", owner: "UI", summary: dashboard },
      ],
      store.candidateId,
      { requireExternalRevisions: true },
    );
    assert.equal(report.ok, mode === "same");
    assert.deepEqual(report.external, {
      shared: size === null ? 0 : 1,
      different: mode === "different" ? 1 : 0,
      retained: mode === "retained" ? 1 : 0,
    });
    options.push({
      mode,
      size,
      revision: dashboard.externalDependencies[0].revision,
      ok: report.ok,
    });
  }
  return { candidateId: store.candidateId, id, revision, options };
}

export async function testRevisions(args) {
  const expected = JSON.parse(
    await readFile(new URL("../src/data/revisions.json", import.meta.url), "utf8"),
  );
  assert.deepEqual(await compareExamples(args), expected);
  console.log(
    "Verified the three external revision examples with the installed CLI and review API.",
  );
}
