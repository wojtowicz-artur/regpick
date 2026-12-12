import { describe, expect, it } from "vitest";
import { extractDependencies } from "../packCore.js";

describe("package detection in packed components", () => {
  it("collects each external package once and preserves scopes", () => {
    expect(
      extractDependencies(`
      import { useState } from 'react';
      import * as React from "react";
      import type {
        Example,
      } from '@acme/example/types';
      import 'reset-css/style.css';
      export { example } from 'other/lib';
      const lazy = import("@acme/lazy/subpath");
      const helper = require("util-package/helper");
    `),
    ).toEqual(["react", "@acme/example", "reset-css", "other", "@acme/lazy", "util-package"]);
  });

  it("skips built-ins, local paths and project aliases", () => {
    expect(
      extractDependencies(`
      import fs from "node:fs/promises";
      import "path";
      import example from "@/lib/example";
      import relative from "../utils";
      import absolute from "/src/absolute";
      import optional from "#optional";
      import("~/icons");
      import("https://example.test/entry.js");
    `),
    ).toEqual([]);
  });
});
