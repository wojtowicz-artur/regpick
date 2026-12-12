import { describe, expect, it } from "vitest";

import { resolveListSourceDecision } from "@/domain/listCore.js";
import { resolveRegistrySource } from "@/domain/registrySource.js";

describe("list core", () => {
  it("keeps inherited property names as literal sources", () => {
    expect(resolveRegistrySource("constructor", {})).toBe("constructor");
  });

  it("resolves alias to configured source", () => {
    expect(resolveRegistrySource("tebra", { tebra: "./registry" })).toBe("./registry");
  });

  it("uses provided input first", () => {
    const decision = resolveListSourceDecision("tebra", {
      tebra: "./registry",
    });
    expect(decision).toEqual({ source: "./registry", requiresPrompt: false });
  });

  it("uses first alias when input is missing", () => {
    const decision = resolveListSourceDecision(undefined, {
      alpha: "./a",
      beta: "./b",
    });
    expect(decision).toEqual({ source: "./a", requiresPrompt: false });
  });

  it("requires prompt when no input and no aliases", () => {
    const decision = resolveListSourceDecision(undefined, {});
    expect(decision).toEqual({ source: null, requiresPrompt: true });
  });
});
