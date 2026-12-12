import type { PromptPort } from "@/interfaces/prompt/port.js";
import { Effect } from "effect";
import { vi } from "vitest";

type Prompt = typeof PromptPort.Service;

export const createMockPrompt = (interactive = true) =>
  ({
    interactive,
    selectItems: vi.fn<Prompt["selectItems"]>((items) => Effect.succeed(items)),
    resolveConflicts: vi.fn<Prompt["resolveConflicts"]>((conflicts, policy) =>
      Effect.succeed(
        policy === "skip" ? { writes: [], skipped: conflicts } : { writes: conflicts, skipped: [] },
      ),
    ),
    confirmInstall: vi.fn<Prompt["confirmInstall"]>(() => Effect.void),
    confirmDependencyInstall: vi.fn<Prompt["confirmDependencyInstall"]>(() => Effect.succeed(true)),
    intro: vi.fn(() => Effect.void),
    outro: vi.fn(() => Effect.void),
    info: vi.fn(() => Effect.void),
    warn: vi.fn(() => Effect.void),
    error: vi.fn(() => Effect.void),
    success: vi.fn(() => Effect.void),
    log: vi.fn(() => Effect.void),
    text: vi.fn<Prompt["text"]>(({ defaultValue }) => Effect.succeed(defaultValue ?? "")),
    confirm: vi.fn<Prompt["confirm"]>(() => Effect.succeed(true)),
    select: vi.fn<Prompt["select"]>(({ options }) => Effect.succeed(options[0].value)),
    multiselect: vi.fn<Prompt["multiselect"]>(({ options }) =>
      Effect.succeed(options.map((option) => option.value)),
    ),
  }) satisfies Prompt;
