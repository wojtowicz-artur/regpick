#!/usr/bin/env node

import { createRequire } from "node:module";
import satisfies from "semver/functions/satisfies.js";

const { engines } = createRequire(import.meta.url)("../package.json");
if (!satisfies(process.versions.node, engines.node)) {
  console.error(`Regpick requires Node.js ${engines.node}. Detected ${process.versions.node}.`);
  process.exitCode = 1;
} else {
  await import("../dist/index.mjs");
}
