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

  it("distinguishes TSX syntax from examples of imports", () => {
    expect(
      extractDependencies(`
        // import 'deleted-addon'
        /* export * from "old-example" */
        const demo = "import { x } from 'sample-library'";
        const code = \`require('sample-helper')\`;
        const matcher = /require('pattern')/;
        const identity = <T,>(arg: T) => arg;
        const element = <p title="import 'in-title'">import 'in-text'{import('in-jsx/lib')}</p>;
        const helper = obj.require("member");
        const path = import("computed" + suffix);
        const lazy = import(/* step */ '@org/entry/subpath', { with: { type: 'json' } });
        const data = require( /* shared */ "real/module");
        export * as tools from "toolkit";
      `),
    ).toEqual(["in-jsx", "@org/entry", "real", "toolkit"]);
  });

  it("handles angle-bracket assertions, typed references and CommonJS imports", () => {
    expect(
      extractDependencies(
        `
        import data = require("package-one");
        const x = <number>data.result;
        type Value = import("types/lib").Value;
        export type { Helper } from "@org/util/types";
      `,
        "index.ts",
      ),
    ).toEqual(["package-one", "types", "@org/util"]);
  });
});
