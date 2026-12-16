// Exercise a consumer install outside the checkout so undeclared imports and
// missing files cannot be satisfied by the development tree.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execa } from "execa";
import { auditApi } from "./audit-api.mjs";
import { testExports } from "./test-exports.mjs";
import { testCompatibility } from "./test-compatibility.mjs";

const lockfiles = {
  npm: "package-lock.json",
  pnpm: "pnpm-lock.yaml",
  yarn: "yarn.lock",
  bun: "bun.lock",
};
const { values, positionals: managers } = parseArgs({
  allowPositionals: true,
  options: {
    examples: { type: "boolean" },
    archive: { type: "string" },
    published: { type: "boolean" },
  },
});
assert.ok(!values.published || !values.archive, "Choose --published or --archive.");
if (!managers.length) managers.push("npm");
const temp = await mkdtemp(path.join(tmpdir(), "regpick package "));
const consumer = path.join(temp, "consumer");
const bin = path.join(consumer, "node_modules", ".bin", "regpick");
const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));
const writeJson = (file, value) => writeFile(file, JSON.stringify(value));

let packedArchive;
async function installPackage() {
  await mkdir(consumer);
  const expected = await readJson("package.json");
  let source;
  if (values.published) {
    // Exercise the same dist-tag a first-time user installs. A local tarball
    // or an exact version would miss a stale npm latest tag.
    source = expected.name + "@latest";
  } else if (values.archive) {
    const archive = path.resolve(values.archive);
    const name = path.basename(archive);
    assert.ok(name.startsWith("regpick-") && name.endsWith(".tgz"));
    const hash = createHash("sha256")
      .update(await readFile(archive))
      .digest("hex");
    assert.equal((await readFile(archive + ".sha256", "utf8")).trim(), hash + "  " + name);
    expected.version = name.slice("regpick-".length, -4);
    source = archive;
  } else {
    await execa("npm", ["pack", "--ignore-scripts", "--pack-destination", temp]);
    const archives = (await readdir(temp)).filter((name) => name.endsWith(".tgz"));
    assert.equal(archives.length, 1);
    source = path.join(temp, archives[0]);
    packedArchive = source;
  }
  await writeJson(path.join(consumer, "package.json"), {
    name: "consumer",
    private: true,
    type: "module",
  });
  const fresh = values.published
    ? ["--prefer-online", "--cache", path.join(temp, "npm-cache")]
    : [];
  await execa("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts", ...fresh, source], {
    cwd: consumer,
  });
  const installed = path.join(consumer, "node_modules", "regpick");
  const pkg = await readJson(path.join(installed, "package.json"));
  assert.equal(pkg.name, expected.name);
  // Never run an older CLI, even to request --version or a dry run.
  assert.equal(
    pkg.version,
    expected.version,
    "Expected " + expected.version + ", installed " + pkg.version + " from " + source,
  );
  assert.equal((await execa(bin, ["--version"], { cwd: consumer })).stdout, expected.version);
  for (const shell of ["bash", "zsh"]) {
    const { stdout } = await execa(bin, ["completion", shell], { cwd: consumer });
    assert.ok(stdout.startsWith("# Regpick completion for " + shell + "\n"));
    assert.ok(stdout.endsWith(shell === "bash" ? "complete -F _regpick regpick" : "compdef _regpick regpick"));
  }
  const version = await execa(bin, ["-v", "--json"], { cwd: consumer });
  assert.deepEqual(JSON.parse(version.stdout), {
    schemaVersion: 1,
    status: "version",
    version: expected.version,
  });
  assert.equal(pkg.dependencies.effect, undefined);
  assert.equal(pkg.dependencies["@babel/parser"], undefined);
  assert.match(
    await readFile(path.join(installed, "dist/licenses/babel-parser/LICENSE"), "utf8"),
    /Copyright/,
  );
  assert.match(
    await readFile(path.join(installed, "dist/licenses/shadcn/LICENSE.md"), "utf8"),
    /Copyright .*shadcn/,
  );
  for (const notice of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) {
    assert.ok(
      (await readFile(path.join(installed, "dist/licenses/effect", notice), "utf8")).length,
    );
  }
  const run = (...args) => execa(process.execPath, args, { cwd: consumer });
  await writeJson(path.join(consumer, "registry.json"), {
    items: [
      { name: "sample", files: [{ path: "sample.ts", target: "sample.ts", content: "sample" }] },
    ],
  });
  await writeJson(path.join(consumer, "components.json"), {
    aliases: { components: "@/components", utils: "@/shared/cn" },
    registries: { "@demo": "./{name}.json", "@shared": "./shared-{name}.json" },
  });
  await writeJson(path.join(consumer, "jsconfig.json"), {
    compilerOptions: { paths: { "@/*": ["./src/*"] } },
  });
  await writeJson(path.join(consumer, "shared-mark.json"), {
    name: "mark",
    type: "registry:ui",
    version: "1.2.0",
    files: [{ path: "ui/mark.tsx", type: "registry:ui", content: "export const size=12" }],
  });
  await writeJson(path.join(consumer, "card.json"), {
    name: "card",
    registryDependencies: ["@shared/mark"],
    type: "registry:ui",
    files: [
      { path: "ui/card.tsx", type: "registry:ui", content: 'import { cn } from "@/lib/utils"' },
    ],
  });
  const catalog = path.join(consumer, "public", "r");
  await mkdir(catalog, { recursive: true });
  await writeJson(path.join(catalog, "registry.json"), {
    name: "demo",
    items: [{ name: "card", type: "registry:ui" }],
  });
  await writeJson(
    path.join(catalog, "card.json"),
    await readJson(path.join(consumer, "card.json")),
  );
  const buildOptions = [
    "public/r",
    "--format",
    "shadcn",
    "--registry",
    "@demo",
    "--select",
    "card",
  ];
  const checked = JSON.parse(
    (await execa(bin, ["validate", ...buildOptions, "--json"], { cwd: consumer })).stdout,
  );
  assert.equal(checked.build.checked, 1);
  await execa(bin, ["pack", ...buildOptions], { cwd: consumer });
  const candidate = await readFile(path.join(consumer, "release.json"));
  assert.equal(checked.build.candidateId, createHash("sha256").update(candidate).digest("hex"));
  const before = await readdir(consumer);
  const schema = await execa(bin, ["validate", "card.json", "--format", "shadcn", "--json"], {
    cwd: consumer,
  });
  assert.equal(JSON.parse(schema.stdout).status, "ok");
  const named = await execa(bin, ["add", "@demo/card", "--offline", "--diff", "--json"], {
    cwd: consumer,
  });
  const [detail] = JSON.parse(named.stdout).components.find((item) => item.name === "@demo/card")
    .files.details;
  assert.equal(detail.path, "src/components/ui/card.tsx");
  assert.match(detail.diff, /@\/shared\/cn/);
  const result = await run(
    "--input-type=module",
    "-e",
    `
    import assert from "node:assert/strict";
    import {createRequire} from "node:module";
    const snapshot = () => ["SIGINT","SIGTERM","uncaughtException","unhandledRejection"].map(name => process.listeners(name));
    const original = snapshot();
    const cwd = process.cwd();
    const exit = process.exitCode;
    const { defineConfig, createRegpick, openProject } = await import("regpick");
    const project = openProject({cwd});
    assert.equal((await project.plan({kind:"update"})).status,"unchanged");
    assert.equal("apply" in project, false);
    const require = createRequire(import.meta.url);
    assert.equal(require("regpick/regpick.config.schema.json").title, "regpick config");
    assert.equal(require("regpick/regpick.registry.schema.json").title, "regpick registry");
    assert.equal(require("regpick/regpick.result.schema.json").title, "regpick CLI result v1");
    assert.equal(defineConfig({install:{overwritePolicy:"skip"}}).install.overwritePolicy, "skip");
    const {summarizeUpdate, summarizeProject, reviewTable}=await import("regpick/review");
    const client = createRegpick({ cwd });
    const build = await client.validate("public/r",{format:"shadcn", registry:"@demo",components:["card"]});
    assert.equal(build.status,"ok");
    assert.equal(build.build.candidateId,"${checked.build.candidateId}");
    const check = summarizeUpdate(await client.planUpdate());
    assert.equal(check.outcome,"untracked");
    const combined = summarizeProject(await client.planUpdate(), await client.doctor());
    assert.equal(combined.version, 2);
    assert.equal(combined.doctor.status, "untracked");
    assert.equal(reviewTable([{project:"app",owner:"Design",summary:check}]).ok,false);
    const plan = await client.plan({registry:"registry.json", components:["sample"]});
    assert.equal(plan.status, "preview", JSON.stringify(plan));
    assert.equal(plan.components[0].files.created, 1);
    assert.equal((await client.list("unknown.json")).status, "error");
    assert.equal(process.cwd(), cwd);
    assert.equal(process.exitCode, exit);
    assert.deepEqual(snapshot(), original);
  `,
  );
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "");
  assert.deepEqual(await readdir(consumer), before);
  await execa(bin, ["add", "@demo/card", "--offline", "--yes"], { cwd: consumer });
  await run(
    "--input-type=module",
    "-e",
    `
    import assert from "node:assert/strict";
    import {createRegpick} from "regpick";
    import {summarizeUpdate,summarizeProject,summarizeCandidate,reviewTable,evaluateRelease,renderMarkdown,reviewReadiness,summarizeReadiness,evaluateReadiness,renderReadinessMarkdown} from "regpick/review";
    const client=createRegpick({cwd:process.cwd(),offline:true});
    const result=await client.planUpdate({registry:"@demo",candidate:"release.json"});
    assert.equal(result.reason,"no_updates",JSON.stringify(result));
    assert.equal(result.externalDependencies[0].name,"@shared/mark");
    const health=await client.doctor();
    const summary=summarizeCandidate(result,health);
    for(const partial of [summarizeUpdate(result),summarizeProject(result,health)]) {
      const row={project:"app",owner:"UI",summary:partial};
      assert.equal(evaluateRelease([row]).ok,false);
      assert.equal(reviewTable([row],result.candidateId).assessed,0);
    }
    assert.equal(summary.version,3);
    assert.doesNotMatch(JSON.stringify(summary),/@shared|1\\.2\\.0|mark/);
    const report=reviewTable([{project:"app",owner:"UI",summary}],result.candidateId,{requireExternalRevisions:true});
    assert.equal(report.ok,true);
    assert.equal(report.external.different,0);
    const plan = await client.planUpdate({registry:"@demo",candidate:"release.json",explain:true,typecheck:true});
    const details = summarizeReadiness(plan,await client.doctor({bases:true}));
    assert.equal(details.version,4);
    assert.equal(details.typecheck,"no_changes");
    const readiness = reviewReadiness([{project:"app",owner:"UI",summary:details}],result.candidateId);
    const assessment = evaluateReadiness([{project:"app",owner:"UI",summary:details}],result.candidateId);
    assert.deepEqual({...assessment,markdown:renderReadinessMarkdown(assessment)},readiness);
    assert.equal(readiness.ok,false);
    assert.deepEqual(readiness.rows[0].blockers,["bases"]);
    const roster = [{project:"app",owner:"UI",summary}];
    assert.equal(renderMarkdown(evaluateRelease(roster,result.candidateId)),report.markdown);
  `,
  );
  await writeJson(path.join(consumer, "projects.json"), [
    { project: "app", owner: "UI", cwd: ".", registry: "@demo" },
    { project: "docs", owner: "UI", artifact: "absent.json" },
  ]);
  const review = await execa(
    bin,
    ["review", "projects.json", "--candidate", "release.json", "--offline", "--format", "json", "--check"],
    { cwd: consumer, reject: false },
  );
  assert.equal(review.exitCode, 2, review.stderr || review.stdout);
  const assessment = JSON.parse(review.stdout);
  assert.equal(assessment.candidate, checked.build.candidateId);
  assert.deepEqual(assessment.rows.map((row) => row.decision), ["blocked", "incomplete"]);
  assert.deepEqual(assessment.rows[0].blockers, ["bases"]);
  console.log("Verified multi-project review with a local checkout and a missing CI summary.");
  await writeFile(
    path.join(consumer, "config.ts"),
    `
    import {createRegpick, defineConfig, type RegpickPlugin, type RegpickConfigInput, type RegpickResult, type RegpickResponse} from "regpick";
    import {openProject} from "regpick";
    import {openWriter} from "regpick/write";
    import {testResources, testResource, testSource, testTransform, defineSource, defineTransform, defineResource, type ResourceDefinition, type ResourceClaim, type ResourceInput} from "regpick/plugin";
    const resource:ResourceDefinition = defineResource({
      name:"acme:radius",version:"1",
      resolve({value,component}: ResourceInput): ResourceClaim[] {
        return [
          {kind:"json-property",path:"tokens.json",pointer:"/"+component,value},
          {kind:"css-variable",path:"theme.css",selector:":root",name:"--radius",value:String(value)}
        ];
      }
    });
    const v2:2=resource.apiVersion;
    const cases: readonly import("regpick/plugin").ResourceTestCase[] = [{plugin:resource,input:{component:"card",value:8}}];
    const suite: Promise<readonly (readonly ResourceClaim[])[]> = testResources(cases);
    const validationOptions: import("regpick").ValidationOptions = {format:"shadcn", components:["button"]};
    const doctorOptions: import("regpick").DoctorOptions = {bases:true};
    const displayOptions: import("regpick").ProjectDisplayOptions = {explain:true};
    openProject().validate("public/r", validationOptions);
    createRegpick().doctor(doctorOptions);
    openProject().plan({kind:"update"}, displayOptions);
    const claims: Promise<readonly ResourceClaim[]> = testResource(resource, {component:"button", value:8});
    const names: Promise<readonly string[]> = testSource(defineSource({
      name:"demo",version:"1",scheme:"acme",load:async()=>"[]"
    }),{locator:"acme://test"});
    const output: Promise<string|null> = testTransform(defineTransform({
      name:"demo",version:"1",transform:()=>null
    }),{component:"button",path:"a.ts",content:""});
    // @ts-expect-error Resource fixtures require a scalar.
    testResource(resource,{component:"button",value:[]});
    // @ts-expect-error Definitions cannot create commands.
    const unsafe:ResourceClaim={kind:"command",command:"run"};
    defineConfig({install:{jsonTargets:["tokens.json"],cssTargets:["theme.css"]},plugins:[
      resource,
      defineSource({name:"local",version:"1",scheme:"acme",load: async (id,ctx) => ctx.getText(id)}),
      defineTransform({name:"mark",version:"1",transform:({content,path})=>path.endsWith(".ts")?content:null})
    ]});
    const reader = openProject();
    const writer = openWriter();
    const review = await reader.reviewConflicts({kind:"update",components:["button"]});
    if (review.status === "reviewed") {
      const report: import("regpick").ConflictReport = review;
      const conflicts: readonly import("regpick").ResourceConflict[] = report.conflicts;
      const counts: Readonly<Record<import("regpick").ResourceKind, number>> = report.counts;
      // @ts-expect-error The common report has no replay capability.
      report.draft;
      for (const conflict of conflicts) {
        // @ts-expect-error Raw content is private.
        conflict.value;
      }
      if (review.draft) {
        const ids = review.draft.questions.map((q) => q.id);
        const plan: import("regpick").UpdatePlan = await reader.resolve(review.draft, [{ids,choice:"local"}]);
      }
      // @ts-expect-error A review cannot authorize a write.
      writer.apply(review,{project:true,packages:"deny"});
    }
    // @ts-expect-error Only additions and updates produce file questions.
    reader.reviewConflicts({kind:"remove",components:["button"]});
    const update = await reader.plan({kind:"update",components:["button"]});
    if (update.status === "ready") {
      for (const property of update.view.jsonProperties ?? []) {
        const pointer: string = property.pointer;
        // @ts-expect-error The public review never exposes private edit content.
        property.content;
      }
      const receipt = await writer.apply(update.ref,{project:true,packages:"deny"});
      if (receipt.status === "applied") console.log(receipt.planId);
      // @ts-expect-error The reader has no write permission.
      reader.apply(update.ref);
      // @ts-expect-error Consent is required for every write.
      writer.apply(update.ref);
    }
    const input={registry:"ui",components:["button"]} as const;
    const addition:import("regpick").AddPlan=await reader.plan({kind:"add",...input});
    if(addition.status==="needs_decision"){
      const resolved:import("regpick").AddPlan=await reader.resolve(addition,[{id:addition.questions[0].id,choice:"local"}]);
      if(resolved.status==="ready") {
        const name:"add"=resolved.view.command;
        const ref:import("regpick").ProjectReference=resolved.ref;
        const receipt:import("regpick/write").ProjectReceipt=await writer.apply(ref,{project:true,packages:"deny"});
      }
    }
    const tracked:import("regpick").TrackPlan=await reader.plan({kind:"track",...input,from:"HEAD"});
    if(tracked.status==="blocked"){
      const commit:string|null=tracked.view.commit;
      // @ts-expect-error Unverified tracking cannot be applied.
      writer.apply(tracked.ref,{project:true,packages:"deny"});
    }
    const removal:import("regpick").RemovePlan=await reader.plan({kind:"remove",...input});
    if(removal.status==="ready"){
      const action:string=removal.view.components[0].files[0].action;
      await writer.apply(removal.ref,{project:true,packages:"deny"});
    }
    // @ts-expect-error Removal always needs an explicit set of targets.
    reader.plan({kind:"remove"});
    // @ts-expect-error Tracking never permits overwriting working files.
    reader.plan({kind:"track",...input,overwrite:true});
    const candidate = await reader.previewCandidate({candidate:"r.json", registry:"@demo"});
    // @ts-expect-error A candidate preview is never a writable reference.
    writer.apply(candidate,{project:true,packages:"allow"});
    // @ts-expect-error Candidates have a separate preview method.
    reader.plan({kind:"update",candidate:"r.json"});
    const client = createRegpick({ cwd: process.cwd(), signal: new AbortController().signal });
    const plan: RegpickResponse<"add"> = await client.plan({ registry: "ui", components: ["button"] as const });
    if (plan.status === "error") {
      const code: string = plan.error.code;
    } else {
      const action: string = plan.components[0].files.details[0].action;
      const command: "add" = plan.command;
    }
    const tracking:RegpickResponse<"track">=await client.planTracking({registry:"ui",components:["button"],from:"HEAD",portable:true,bases:true});
    const inspection = await client.doctor({bases:true});
    if (inspection.status !== "error") {
      const ready: boolean | undefined = inspection.mergeBases?.ready;
    }
    const {reviewTable,summarizeUpdate,summarizeProject,summarizeCandidate} = await import("regpick/review");
    const preview=await client.planUpdate({registry:"@demo",candidate:"release.json"});
    const {reviewProvenance, summarizeProvenance, comparePluginVersions, pluginId} = await import("regpick/review");
    for (const component of reviewProvenance(preview) ?? [])
      for (const plugin of component.plugins) pluginId(plugin.name);
    const provenance: import("regpick/review").ProvenanceSummary | undefined = summarizeProvenance(preview);
    comparePluginVersions([provenance]);
    const {summarizeReadiness, reviewReadiness} = await import("regpick/review");
    const detail:import("regpick/review").ReadinessSummary = summarizeReadiness(preview, inspection);
    const readiness:import("regpick/review").ReadinessReport = reviewReadiness([{project:"web",owner:"Web",summary:detail}],"a".repeat(64));
    const {evaluateReadiness,renderReadinessMarkdown} = await import("regpick/review");
    const evaluation:import("regpick/review").ReadinessEvaluation=evaluateReadiness([{project:"web",owner:"Web",summary:detail}],"a".repeat(64));
    const entry: import("regpick/review").ReadinessRow = evaluation.rows[0];
    const decision: import("regpick/review").ReadinessDecision = entry.decision;
    const blockers: readonly import("regpick/review").ReadinessBlocker[] = evaluation.rows[0].blockers;
    const markdown: string = renderReadinessMarkdown(evaluation,{maxRows:10});
    const safe:import("regpick/review").CandidateSummary=summarizeCandidate(preview,await client.doctor());
    const comparison=reviewTable([{project:"web",owner:"Team",summary:safe}],undefined,{requireExternalRevisions:true});
    const count: number|undefined = comparison.external?.different;
    const differences: readonly string[]|undefined = comparison.differentExternalIds;
    if (preview.status !== "error") for (const dep of preview.externalDependencies ?? []) {
      const key:string=dep.id;
      if(dep.status==="resolved"){
        const ver:string|null=dep.version;
        const rev:string=dep.revision;
      }
    }
    for (const ref of safe.externalDependencies) {
      const digest:string|null=ref.revision;
      // @ts-expect-error Names are private to the local result.
      ref.name;
    }
    const summary: import("regpick/review").ProjectSummary = summarizeProject(await client.planUpdate(), await client.doctor());
    reviewTable([{project:"app",owner:"UI",summary}], undefined, {requireDoctor:true});
    reviewTable([{project:"app",owner:"UI",summary:summarizeUpdate(await client.planUpdate({registry:"@acme",candidate:"candidate.json"}))}]);
    const validation=await client.validate("card.json",{format:"shadcn"});
    if (validation.status !== "error") console.log(validation.schema);
    const build=await client.validate("public/r",{format:"shadcn", registry:"@demo",components:["card"] as const});
    if (build.status !== "error" && build.build) {
      const digest: string|undefined = build.build.candidateId;
      const count: number = build.build.total;
      for(const issue of build.issues) if (issue.code === "missing_import") {
        const roots: readonly string[] = issue.affected;
        const name: string | undefined = issue.dependency;
      }
    }
    const status = await client.status();
    if (status.status !== "error") {
      const command: "status" = status.command;
      // @ts-expect-error Only previews report planned package installs.
      status.packages;
    }
    // @ts-expect-error A plan cannot apply changes.
    client.planUpdate({dryRun: false});
    // @ts-expect-error The API requires explicit names for removals.
    client.planRemoval({});
    // @ts-expect-error No writable command exists on the client.
    client.add("ui", "button");
    function inspect(result: RegpickResult) {
      if (result.status === "error") return result.error.code;
      if (result.status === "updates_available") return result.components[0]?.files.conflicts;
      // @ts-expect-error Raw source and private state must stay out of public results.
      return result.plan;
    }
    const transform: RegpickPlugin = {
      type: "file-transform", apiVersion: 1, version: "1", name: "test",
      transform({content, path}) { return path.endsWith(".ts") ? content : null; }
    };
    // @ts-expect-error The old positional transform callback is no longer supported.
    defineConfig({plugins: [{type: "transform", name: "test", transform: () => null}]});
    // @ts-expect-error Custom managers require an explicit implementation version.
    defineConfig({plugins: [{type: "package-manager", apiVersion: 1, name: "acme", detect: () => true, buildInstallCommands: () => []}]});
    const settings: RegpickConfigInput = {plugins: [transform], install: {overwritePolicy: "skip"}};
    export default defineConfig(settings);
    // @ts-expect-error Unknown overwrite policies must fail type checking.
    defineConfig({install: {overwritePolicy: "invalid"}});
  `,
  );
  await testExports(consumer, pkg);
  const audit = await auditApi(installed);
  console.log(
    `Checked declarations against ${audit.baseline} and ${audit.recent.baseline} across ${audit.entries.length} entry points.`,
  );
  assert.match((await execa(bin, ["--help"], { cwd: consumer })).stdout, /regpick help start/);
  console.log(`Verified installed package ${pkg.name}@${pkg.version} and public TypeScript API.`);
}

// Use the installed package in the parent directory. No dependency download
// is needed to exercise the exact scripts shipped in each starter.
async function testStarters() {
  const pkg = await readJson(path.join(consumer, "node_modules", "regpick", "package.json"));
  for (const kind of ["registry", "source", "transform", "resource"]) {
    const name = "sample-" + kind;
    const args = kind === "registry" ? ["registry", name] : ["plugin", name, "--type", kind];
    await execa(bin, ["create", ...args, "--yes"], { cwd: consumer });
    const cwd = path.join(consumer, name);
    assert.equal(
      (await readJson(path.join(cwd, "package.json"))).devDependencies.regpick,
      pkg.version,
    );
    await execa("npm", ["test"], { cwd });
    const preview = await execa("npm", ["run", "preview"], { cwd });
    assert.match(preview.stdout, /label\.ts/);
    assert.ok(!(await readdir(cwd)).includes("src"));
  }
  console.log("Verified all four starter projects with npm test and npm run preview.");
}

async function testProjectApi() {
  const cwd = path.join(consumer, "project");
  await mkdir(cwd);
  await writeFile(
    path.join(cwd, "regpick.mjs"),
    `
    import {readFile} from "node:fs/promises";
    import {defineConfig} from "regpick";
    import {defineSource,defineTransform} from "regpick/plugin";
    export default defineConfig({plugins:[
      defineSource({name:"catalog",scheme:"acme",version:"1",async load(locator,{offline,signal}){
        if(locator !== "acme://ui" || !offline || signal.aborted) throw new Error("Unexpected request");
        return readFile(new URL("./inline.json",import.meta.url));
      }}),
      defineTransform({name:"one",version:"1",transform:({component,path,content})=>[component,path,content].join("/")}),
      defineTransform({name:"two",version:"1",transform:({content})=>content.toUpperCase()}),
    ]});
  `,
  );
  const registry = (content) =>
    writeJson(path.join(cwd, "inline.json"), {
      items: [{ name: "tag", files: [{ path: "tag.ts", target: "tag.ts", content }] }],
    });
  const file = path.join(cwd, "tag.ts");
  await registry("initial");
  await execa(bin, ["add", "acme://ui", "tag", "--yes", "--offline"], { cwd });
  assert.equal(await readFile(file, "utf8"), "TAG/TAG.TS/INITIAL");
  await registry("updated");
  await writeFile(file, "local edit");
  await execa(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import assert from "node:assert/strict";
    import {openProject} from "regpick";
    import {openWriter} from "regpick/write";
    const project=openProject({offline:true});
    const report=await project.reviewConflicts({kind:"update"});
    assert.equal(report.status,"reviewed",JSON.stringify(report));
    assert.equal(report.counts.file,1);
    const ids=report.draft.questions.map((q)=>q.id);
    const plan=await project.resolve(report.draft,[{ids,choice:"registry"}]);
    assert.equal(plan.status,"ready",JSON.stringify(plan));
    const ref=JSON.parse(JSON.stringify(plan.ref));
    const receipt=await openWriter({offline:true}).apply(ref,{project:true,packages:"deny"});
    assert.equal(receipt.status,"applied",JSON.stringify(receipt));
    assert.equal((await project.plan({kind:"update"})).status,"unchanged");
  `,
    ],
    { cwd },
  );
  assert.equal(await readFile(file, "utf8"), "TAG/TAG.TS/UPDATED");
  await execa(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import assert from "node:assert/strict";
    import {readFile, writeFile} from "node:fs/promises";
    import {openProject} from "regpick";
    import {openWriter} from "regpick/write";
    const project=openProject({offline:true});
    const writer=openWriter({offline:true});
    async function apply(kind) {
      const plan=await project.plan({kind,registry:"acme://ui",components:["tag"]});
      assert.equal(plan.status,"ready",JSON.stringify(plan));
      const receipt=await writer.apply(JSON.parse(JSON.stringify(plan.ref)),{project:true,packages:"deny"});
      assert.equal(receipt.status,"applied",JSON.stringify(receipt));
    }
    await apply("remove");
    await assert.rejects(readFile("tag.ts"),{code:"ENOENT"});
    await apply("add");
    const content=await readFile("tag.ts","utf8");
    assert.equal(content,"TAG/TAG.TS/UPDATED");
    await apply("remove");
    await writeFile("tag.ts",content);
    await apply("track");
    await writeFile("tag.ts","customized");
    await apply("remove");
    assert.equal(await readFile("tag.ts","utf8"),"customized");
  `,
    ],
    { cwd, env: { REGPICK_CACHE_DIR: path.join(temp, "cache") } },
  );
  console.log("Verified project planning and writes for add, update, track and remove.");
}

// Run against the installed package, including npm latest after publication.
// Verify that a JSON null is a value and only the last owner can release it.
async function testJsonProperties() {
  const cwd = path.join(consumer, "properties");
  await mkdir(cwd);
  const target = path.join(cwd, "tokens.json");
  const original = '{"theme":{"local": 1.00}}\r\n';
  await writeFile(target, original);
  await writeJson(path.join(cwd, "regpick.config.json"), {
    install: { jsonTargets: ["tokens.json"] },
  });
  await writeJson(path.join(cwd, "registry.json"), {
    items: ["button", "card"].map((name) => ({
      name,
      files: [],
      jsonProperties: [{ path: "tokens.json", pointer: "/theme/radius", value: null }],
    })),
  });
  const cli = (...args) => execa(bin, args, { cwd });
  const args = ["add", "./registry.json", "button", "card", "--offline"];
  const view = JSON.parse((await cli(...args, "--diff", "--json")).stdout);
  assert.equal(view.jsonProperties.length, 1);
  assert.equal(view.jsonProperties[0].diff, "+ null");
  assert.deepEqual(view.jsonProperties[0].owners, ["button", "card"]);
  assert.equal(await readFile(target, "utf8"), original);
  await cli(...args, "--yes");
  const added = await readFile(target, "utf8");
  assert.equal(JSON.parse(added).theme.radius, null);
  assert.equal(
    JSON.parse(await readFile(path.join(cwd, "regpick.lock.json"), "utf8")).lockfileVersion,
    5,
  );
  await cli("remove", "card", "--yes");
  assert.equal(await readFile(target, "utf8"), added);
  await cli("remove", "button", "--yes");
  assert.equal(await readFile(target, "utf8"), original);
  console.log("Verified JSON null, sharing, lockfile v5 and byte-for-byte restoration.");
}

// Run the same external module and registry a consumer can copy from examples.
async function testResourcePlugin() {
  const cwd = path.join(consumer, "resource-plugin");
  await cp("examples/resource-plugin", cwd, { recursive: true });
  await cp("examples/plugin-contracts.mjs", path.join(consumer, "plugin-contracts.mjs"));
  await execa(process.execPath, ["plugin-contracts.mjs"], { cwd: consumer });
  const read = (file) => readFile(path.join(cwd, file), "utf8");
  const cli = (...args) => execa(bin, args, { cwd });
  const json = await read("tokens.json");
  const css = "@layer base {\n" + (await read("theme.css")) + "}\n";
  await writeFile(path.join(cwd, "theme.css"), css);
  await cli("validate", "./registry.json", "--offline");
  await cli("add", "./registry.json", "button", "card", "--yes", "--offline");
  assert.equal(JSON.parse(await read("tokens.json")).theme.radius, 8);
  assert.match(await read("theme.css"), /--radius: 8px;/);
  const registry = await readJson(path.join(cwd, "registry.json"));
  for (const item of registry.items) item.resources[0].value = 12;
  await writeJson(path.join(cwd, "registry.json"), registry);
  const plan = JSON.parse(
    (await cli("update", "--offline", "--diff", "--explain", "--json")).stdout,
  );
  await execa(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import assert from "node:assert/strict";
    import {reviewProvenance, summarizeProvenance, comparePluginVersions} from "regpick/review";
    const view=JSON.parse(process.argv[1]);
    assert.equal(reviewProvenance(view)[0].plugins[0].name,"acme:radius");
    const artifact=summarizeProvenance(view);
    assert.equal(artifact.plugins.length,1);
    assert.equal(comparePluginVersions([artifact,artifact]).ok,true);
  `,
      JSON.stringify(plan),
    ],
    { cwd },
  );
  assert.equal(plan.jsonProperties[0].action, "replace");
  assert.equal(plan.cssVariables[0].action, "replace");
  await cli("update", "--offline", "--yes", "--expect-plan", plan.planId);
  assert.equal(JSON.parse(await read("tokens.json")).theme.radius, 12);
  assert.match(await read("theme.css"), /--radius: 12px;/);
  await cli("remove", "card", "button", "--yes");
  assert.equal(await read("tokens.json"), json);
  assert.equal(await read("theme.css"), css);
  console.log("Verified a v2 resource plugin across validation, add, approved update and removal.");
}

async function testManager(manager) {
  assert(Object.hasOwn(lockfiles, manager), `Unknown package manager: ${manager}`);
  const cwd = path.join(temp, manager);
  await mkdir(cwd);
  const cli = (...args) =>
    execa(bin, args, { cwd, timeout: 60000, env: { REGPICK_CACHE_DIR: path.join(temp, "cache") } });
  const json = (file, value) => writeJson(path.join(cwd, file), value);
  const pkg = { name: "fixture", version: "1.0.0", private: true };
  await json("package.json", { ...pkg, dependencies: { "test-seed": "file:./seed" } });
  for (const name of ["seed", "runtime", "dev"]) {
    await mkdir(path.join(cwd, name));
    await json(`${name}/package.json`, { ...pkg, name: "test-" + name });
  }
  // Start with a real lockfile so Regpick has to detect this manager.
  const { stdout: version } = await execa(manager, ["--version"], { cwd });
  await execa(manager, ["install"], { cwd, timeout: 60000 });
  const lock = path.join(cwd, lockfiles[manager]);
  assert.match(await readFile(lock, "utf8"), /test-seed/);
  const manifest = (content) =>
    json("registry.json", {
      items: [
        {
          name: "button",
          dependencies: ["test-runtime@file:./runtime"],
          devDependencies: ["file:./dev"],
          files: [{ path: "button.ts", target: "src/button.ts", content }],
        },
      ],
    });
  await manifest("first");
  await cli("init", "--yes");
  assert.match((await cli("list", "registry.json")).stdout, /button/);
  const validation = JSON.parse((await cli("validate", "registry.json", "--json")).stdout);
  assert.equal(validation.status, "ok");
  assert.equal(validation.fileCount, 1);
  assert.deepEqual(validation.issues, []);
  await cli("add", "registry.json", "button", "--yes");
  const project = await readJson(path.join(cwd, "package.json"));
  assert.ok(project.dependencies["test-runtime"]);
  assert.ok(project.devDependencies["test-dev"]);
  for (const dep of ["test-runtime", "test-dev"]) {
    assert.equal((await readJson(path.join(cwd, "node_modules", dep, "package.json"))).name, dep);
    assert.ok((await readFile(lock, "utf8")).includes(dep));
  }
  const file = path.join(cwd, "src/button.ts");
  assert.equal(await readFile(file, "utf8"), "first");
  await cli("doctor");
  const repeat = JSON.parse(
    (await cli("add", "registry.json", "button", "--dry-run", "--json")).stdout,
  );
  assert.deepEqual(repeat.packages, { dependencies: [], devDependencies: [] });
  await manifest("second\nbody\nend\n");
  await cli("update", "--yes", "--save-base");
  assert.equal(await readFile(file, "utf8"), "second\nbody\nend\n");
  const check = JSON.parse((await cli("update", "--check", "--json")).stdout);
  assert.equal(check.schemaVersion, 1);
  assert.equal(check.status, "up_to_date");
  assert.deepEqual(check.components, []);
  assert.match((await cli("status")).stdout, /clean +src\/button.ts/);
  await writeFile(file, "custom\nbody\nend\n");
  const upstream = "second\nbody\nchanged\n";
  await manifest(upstream);
  const plan = JSON.parse((await cli("update", "button", "--merge", "--diff", "--json")).stdout);
  assert.equal(plan.components[0].files.details[0].action, "merge");
  await cli("update", "--yes", "--merge");
  assert.equal(await readFile(file, "utf8"), "custom\nbody\nchanged\n");
  assert.match((await cli("status")).stdout, /modified +src\/button.ts/);
  await cli("cache", "clean", "--yes");
  assert.deepEqual(JSON.parse((await cli("cache", "list", "--json")).stdout).entries, []);
  await writeFile(file, upstream);
  const removal = JSON.parse((await cli("remove", "button", "--dry-run", "--json")).stdout);
  assert.equal(removal.components[0].files[0].action, "delete");
  await cli("remove", "button", "--yes");
  await assert.rejects(readFile(file), { code: "ENOENT" });
  assert.deepEqual((await readJson(path.join(cwd, "regpick.lock.json"))).components, {});
  assert.deepEqual(await readJson(path.join(cwd, "package.json")), project);
  assert.deepEqual(
    (await readdir(cwd)).filter((name) => name.startsWith(".regpick-")),
    [],
  );
  console.log(
    `Packed CLI passed on ${process.platform} with Node ${process.version} and ${manager} ${version}`,
  );
}

// Check the same separator-sensitive paths in the Linux, macOS and Windows jobs.
async function testPortableRegistry() {
  const cwd = path.join(temp, "portable");
  const cli = (...args) => execa(bin, args, { cwd, timeout: 30000 });
  await mkdir(path.join(cwd, "catalog/items/files"), { recursive: true });
  await writeJson(path.join(cwd, "regpick.json"), {
    resolve: { targets: { "registry:file": "src/ui" } },
  });
  await writeJson(path.join(cwd, "catalog/registry.json"), [
    { name: "button", path: "items\\button.json" },
  ]);
  await writeJson(path.join(cwd, "catalog/items/button.json"), {
    name: "button",
    files: [{ path: "files\\button.ts" }, { path: "..\\..\\label.ts", content: "label" }],
  });
  const source = path.join(cwd, "catalog/items/files/button.ts");
  await writeFile(source, "first");
  await cli("validate", "catalog");
  await cli("add", "catalog\\registry.json", "button", "--yes");
  const lock = path.join(cwd, "regpick.lock.json");
  const state = await readJson(lock);
  assert.equal(state.components.button.source, "catalog/registry.json");
  assert.equal(await readFile(path.join(cwd, "src/ui/label.ts"), "utf8"), "label");
  assert.equal(await readFile(path.join(cwd, "src/ui/button.ts"), "utf8"), "first");
  state.components.button.source = "catalog\\registry.json";
  await writeJson(lock, state);
  await writeFile(source, "second");
  await cli("update", "--registry", "catalog", "--yes");
  assert.equal(await readFile(path.join(cwd, "src/ui/button.ts"), "utf8"), "second");
  assert.deepEqual(Object.keys((await readJson(lock)).components), ["button"]);
  const report = JSON.parse((await cli("doctor", "--bases", "--json")).stdout);
  assert.equal(report.mergeBases.total, 2);
  assert.equal(report.mergeBases.ready, false);
  assert.equal(report.components[0].mergeBases.storage, "private");
  assert.equal(report.components[0].mergeBases.files.length, 2);
}

// Both operations load the optional parser chunk from the installed tarball.
async function testPackedImports() {
  const cwd = path.join(temp, "imports");
  const cli = (...args) => execa(bin, args, { cwd, timeout: 30000 });
  await mkdir(path.join(cwd, "source"), { recursive: true });
  const source = `// import 'deleted-addon'
export const demo = "import { x } from '@/demo'";
export const load = () => import(/* lazy */ '@/ui/modal');
`;
  await writeFile(path.join(cwd, "source/card.tsx"), source);
  await cli("pack", "source");
  const manifest = await readJson(path.join(cwd, "source/registry.json"));
  assert.deepEqual(manifest.items[0].dependencies, []);
  await writeJson(path.join(cwd, "regpick.json"), {
    resolve: { aliases: { "@/": "./", "@/ui/": "./components/" } },
  });
  await assert.rejects(cli("add", "source", "card", "--yes"), /Missing local import.*modal/);
  await assert.rejects(readFile(path.join(cwd, "regpick.lock.json")), { code: "ENOENT" });
  await mkdir(path.join(cwd, "src/components/ui/components"), { recursive: true });
  await writeFile(path.join(cwd, "src/components/ui/components/modal.ts"), "export {}");
  await writeJson(path.join(cwd, "tsconfig.json"), {
    compilerOptions: {
      target: "es2022",
      module: "esnext",
      moduleResolution: "bundler",
      skipLibCheck: true,
      types: [],
    },
    include: ["src"],
  });
  await mkdir(path.join(cwd, "node_modules"));
  await symlink(
    path.resolve("node_modules/typescript"),
    path.join(cwd, "node_modules/typescript"),
    "junction",
  );
  const checked = await cli("add", "source", "card", "--typecheck", "--yes", "--json");
  assert.equal(JSON.parse(checked.stdout).typecheck.status, "passed");
  await assert.rejects(readFile(path.join(cwd, "src/components/ui/card.tsx")), { code: "ENOENT" });
  await cli("add", "source", "card", "--yes");
  const installed = await readFile(path.join(cwd, "src/components/ui/card.tsx"), "utf8");
  assert.equal(installed, source.replace("@/ui/modal", "./components/modal"));
  await cli("update", "--check");
}

// Optional network check. Compile an installation in a separate consumer
// so dependencies in this repository cannot mask a missing package.
async function testExamples(label, sources) {
  const cwd = path.join(temp, label);
  await mkdir(cwd);
  await writeJson(path.join(cwd, "package.json"), {
    name: "example-consumer",
    private: true,
    type: "module",
  });
  const cli = (...args) =>
    execa(bin, args, {
      cwd,
      timeout: 120000,
      env: {
        npm_config_ignore_scripts: "true",
        npm_config_audit: "false",
        npm_config_fund: "false",
      },
    });
  let expected = 0;
  for (const file of sources) {
    const source = path.resolve(file);
    const validation = JSON.parse((await cli("validate", source, "--json")).stdout);
    assert.ok(validation.componentCount > 0);
    expected += validation.componentCount;
    await cli("add", source, "--all", "--yes");
  }
  const report = JSON.parse((await cli("doctor", "--json")).stdout);
  assert.equal(report.components.length, expected);
  assert.deepEqual(report.issues, []);
  await writeJson(path.join(cwd, "tsconfig.json"), {
    compilerOptions: {
      strict: true,
      noEmit: true,
      noUnusedParameters: true,
      noUnusedLocals: true,
      verbatimModuleSyntax: true,
      module: "esnext",
      moduleResolution: "bundler",
      target: "es2022",
      jsx: "react-jsx",
    },
    include: ["src"],
  });
  await execa(process.execPath, [path.resolve("node_modules/typescript/bin/tsc")], { cwd });
  console.log(`Installed and type-checked ${expected} components from ${label}.`);
}

try {
  await installPackage();
  await testCompatibility(consumer, bin);
  await testStarters();
  await testProjectApi();
  await testJsonProperties();
  await testResourcePlugin();
  await testPortableRegistry();
  await testPackedImports();
  for (const manager of managers) await testManager(manager);
  if (values.examples) {
    await execa(process.execPath, [
      "scripts/test-dx.mjs",
      path.join(consumer, "node_modules", "regpick", "bin", "regpick.js"),
    ], { stdout: "inherit" });
    await testExamples("examples", [
      "examples/simple-utils-registry",
      "examples/complex-ui-registry",
    ]);
    await testExamples("website demo", ["website/src/data/demo.json"]);
  }
  if (packedArchive && process.env.REGPICK_RELEASE_DIR) {
    const dir = process.env.REGPICK_RELEASE_DIR;
    await mkdir(dir, { recursive: true });
    await cp(packedArchive, path.join(dir, path.basename(packedArchive)), {
      force: false, errorOnExist: true,
    });
  }
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 3 });
}
