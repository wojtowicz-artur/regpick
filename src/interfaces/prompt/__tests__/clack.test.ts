import * as p from "@clack/prompts";
import { Effect } from "effect";
import { beforeEach, expect, it, vi } from "vitest";
import type { RegistryItem } from "@/domain/models/registry.js";
import { createClackPromptLive } from "../clack.js";
import { PromptPort } from "../port.js";
import { terminalText } from "../../terminal.js";

vi.mock("@clack/prompts", () => ({
  multiselect: vi.fn(),
  confirm: vi.fn(),
  log: { info: vi.fn() },
}));

const item: RegistryItem = {
  name: "bu\u001b[0mtton\u0007",
  description: "Click\nhere\r\nplease",
  sourceMeta: {},
  files: [],
  type: "registry:component",
};

beforeEach(() => {
  vi.clearAllMocks();
});

it("cleans picker labels without changing their values or the selected entry", async () => {
  vi.mocked(p.multiselect).mockResolvedValueOnce([item.name]);
  const prompt = await Effect.runPromise(PromptPort.pipe(Effect.provide(createClackPromptLive())));
  const question = prompt.selectItems([item], { source: "ui", flags: { cwd: "." } });
  expect(p.multiselect).not.toHaveBeenCalled();
  expect(await Effect.runPromise(question)).toEqual([item]);
  expect(p.multiselect).toHaveBeenCalledWith(
    expect.objectContaining({
      options: [{ label: "button", hint: "Click here please", value: item.name }],
    }),
  );
});

it("shows target files and package specs before asking for approval", async () => {
  vi.mocked(p.confirm).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  const prompt = await Effect.runPromise(PromptPort.pipe(Effect.provide(createClackPromptLive())));
  const files = prompt.confirmInstall({
    selectedItems: [item],
    plannedWrites: [
      { item, sourceFile: {}, relativeTarget: "button.ts", absoluteTarget: "/app/button.ts" },
    ],
  });
  const deps = prompt.confirmDependencyInstall(["react@18"], ["@types/react@18"], "npm");
  expect(p.log.info).not.toHaveBeenCalled();
  expect(p.confirm).not.toHaveBeenCalled();
  await Effect.runPromise(files);
  expect(p.log.info).toHaveBeenCalledWith("button.ts");
  expect(p.confirm).toHaveBeenCalledWith(
    expect.objectContaining({ message: "Write 1 file as listed?" }),
  );
  expect(await Effect.runPromise(deps)).toBe(false);
  expect(p.log.info).toHaveBeenCalledWith("Dependencies: react@18");
  expect(p.log.info).toHaveBeenCalledWith("Dev dependencies: @types/react@18");
  const messages = vi.mocked(p.log.info).mock.invocationCallOrder;
  const prompts = vi.mocked(p.confirm).mock.invocationCallOrder;
  expect(messages[0]).toBeLessThan(prompts[0]);
  expect(messages[2]).toBeLessThan(prompts[1]);
});

it("preserves readable diffs and strips control characters from terminal output", () => {
  expect(terminalText("a\u001b]0;title\u0007b\u009d0;title\u009cc")).toBe("abc");
  expect(terminalText("Zażółć\r\n+\t\u001b[31m✓\u001b[0m\u0007\b\r")).toBe("Zażółć\n+\t✓");
});
