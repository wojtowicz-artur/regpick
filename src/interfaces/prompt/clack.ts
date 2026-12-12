import { UserCancelled } from "@/core/errors.js";
import type { PlannedWrite } from "@/domain/models/plan.js";
import { Effect, Layer } from "effect";
import pc from "picocolors";
import { PromptPort } from "./port.js";
import { countLabel, terminalLabel, terminalText } from "../terminal.js";

import * as p from "@clack/prompts";

// Safe wrapper for clack
const callPrompt = <T extends string | boolean | string[]>(ask: () => Promise<T | symbol>) =>
  Effect.tryPromise({
    try: ask,
    catch: () => new UserCancelled({ message: "User cancelled" }),
  }).pipe(
    Effect.flatMap((result) => {
      if (typeof result === "symbol") {
        return Effect.fail(new UserCancelled({ message: "User cancelled" }));
      }
      return Effect.succeed(result);
    }),
  );

export const hasInteractiveTerminal = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);

function choice({ value, label, hint }: { value: string; label: string; hint?: string }) {
  return { value, label: terminalLabel(label), hint: hint && terminalLabel(hint) };
}

export const createClackPromptLive = () =>
  Layer.succeed(PromptPort, {
    interactive: hasInteractiveTerminal(),

    selectItems: (items, _intent) =>
      Effect.gen(function* () {
        const selectedNames = yield* callPrompt<string[]>(() =>
          p.multiselect({
            message: "Which components would you like to install?",
            options: items.map(({ name, description }) =>
              choice({ value: name, label: name, hint: description }),
            ),
            required: true,
          }),
        );

        return items.filter((item) => selectedNames.includes(item.name));
      }),

    resolveConflicts: (conflicts, policy) =>
      Effect.gen(function* () {
        if (conflicts.length === 0) return { writes: [], skipped: [] };
        if (policy === "overwrite") return { writes: conflicts, skipped: [] };
        if (policy === "skip") return { writes: [], skipped: conflicts };

        const writes: PlannedWrite[] = [];
        const skipped: PlannedWrite[] = [];

        for (const conflict of conflicts) {
          const targetPath = conflict.absoluteTarget;

          const result = yield* callPrompt<string>(() =>
            p.select({
              message: `File ${pc.cyan(terminalLabel(targetPath))} already exists. Overwrite?`,
              options: [
                { value: "yes", label: "Yes", hint: "Overwrite the file" },
                { value: "no", label: "No", hint: "Skip this file" },
                {
                  value: "all",
                  label: "Yes to all",
                  hint: "Overwrite this and all following conflicts",
                },
                {
                  value: "none",
                  label: "No to all",
                  hint: "Skip this and all following conflicts",
                },
              ],
            }),
          );

          if (result === "all") {
            writes.push(conflict);
            writes.push(...conflicts.slice(conflicts.indexOf(conflict) + 1));
            break;
          }
          if (result === "none") {
            skipped.push(conflict);
            skipped.push(...conflicts.slice(conflicts.indexOf(conflict) + 1));
            break;
          }
          if (result === "yes") {
            writes.push(conflict);
          } else {
            skipped.push(conflict);
          }
        }

        return { writes, skipped };
      }),

    confirmInstall: (plan) =>
      Effect.gen(function* () {
        if (plan.plannedWrites.length === 0) return;

        p.log.info(
          plan.plannedWrites.map((write) => terminalLabel(write.relativeTarget)).join("\n"),
        );
        const result = yield* callPrompt<boolean>(() =>
          p.confirm({
            message: `Write ${countLabel(plan.plannedWrites.length, "file")} as listed?`,
            initialValue: true,
          }),
        );

        if (!result) {
          yield* Effect.fail(new UserCancelled({ message: "User cancelled" }));
        }
      }),

    confirmDependencyInstall: (deps, devDeps, packageManager) =>
      callPrompt<boolean>(() => {
        if (deps.length) p.log.info(`Dependencies: ${deps.map(terminalLabel).join(", ")}`);
        if (devDeps.length)
          p.log.info(`Dev dependencies: ${devDeps.map(terminalLabel).join(", ")}`);
        return p.confirm({
          message: `Install dependencies using ${terminalLabel(packageManager)}?`,
          initialValue: true,
        });
      }),

    intro: (message) => Effect.sync(() => p.intro(terminalText(message))),
    outro: (message) => Effect.sync(() => p.outro(pc.green(terminalText(message)))),
    info: (message) => Effect.sync(() => p.log.info(terminalText(message))),
    warn: (message) => Effect.sync(() => p.log.warn(terminalText(message))),
    error: (message) => Effect.sync(() => p.log.error(terminalText(message))),
    success: (message) => Effect.sync(() => p.log.success(terminalText(message))),
    log: (message) => Effect.sync(() => console.log(terminalText(message))),

    text: (options) =>
      callPrompt<string>(() => p.text({ ...options, message: terminalLabel(options.message) })),
    confirm: (options) =>
      callPrompt<boolean>(() => p.confirm({ ...options, message: terminalLabel(options.message) })),
    select: ({ message, options }) =>
      callPrompt<string>(() =>
        p.select({ message: terminalLabel(message), options: options.map(choice) }),
      ),
    multiselect: ({ message, options, required }) =>
      callPrompt<string[]>(() =>
        p.multiselect({
          message: terminalLabel(message),
          options: options.map(choice),
          required,
        }),
      ),
  });
