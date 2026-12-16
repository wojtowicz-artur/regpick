import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { createMockPrompt } from "@/__tests__/helpers/integration.js";
import type { RemovalResult } from "@/domain/models/results.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { presentCommand } from "../output.js";

const path = "one.ts\n  delete         two.ts";
const diff = "@@ -1 +1 @@\n-old\n+new";
const removal: RemovalResult = {
  command: "remove",
  status: "preview",
  components: [
    {
      name: "button",
      source: "ui\nother",
      version: null,
      files: [{ path, action: "keep_modified" }],
    },
  ],
  jsonProperties: [
    { path: "tokens.json", pointer: "/foo\nbar", owners: ["button"], action: "delete", diff },
  ],
};
const present = (json: boolean) =>
  presentCommand(
    { command: "remove", flags: { cwd: ".", components: ["button"], dryRun: true, json } },
    removal,
    { code: 0 },
  );

it("keeps component and path labels on one line while preserving multiline patches", async () => {
  const prompt = createMockPrompt();
  const log = vi.fn((_message: string) => Effect.void);
  await Effect.runPromise(
    present(false).pipe(Effect.provideService(PromptPort, { ...prompt, log })),
  );
  const lines = log.mock.calls.map(([message]) => message);
  expect(lines.at(-1)).toEqual(diff);
  expect(lines.slice(0, -1).join("")).not.toMatch(/[\n\r\t\u2028\u2029]/);
  expect(lines[1]).toContain("one.ts\\n");
});

it("serializes the original identifiers and patches without using terminal rendering", async () => {
  const prompt = createMockPrompt();
  const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  try {
    await Effect.runPromise(present(true).pipe(Effect.provideService(PromptPort, prompt)));
    expect(write).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({ schemaVersion: 1, ...removal }) + "\n",
    );
    expect(prompt.info).not.toHaveBeenCalled();
    expect(prompt.log).not.toHaveBeenCalled();
    expect(prompt.outro).not.toHaveBeenCalled();
  } finally {
    write.mockRestore();
  }
});
