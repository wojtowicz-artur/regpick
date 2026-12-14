import { Effect } from "effect";
import { UserCancelled, ValidationError } from "@/core/errors.js";
import type { SettingsIntent } from "@/domain/models/intent.js";
import { prepareEdit } from "@/interfaces/config/edit.js";
import { readConfig } from "@/interfaces/config/loader.js";
import { PromptPort } from "@/interfaces/prompt/port.js";
import { terminalLabel } from "@/interfaces/terminal.js";

function display(value: unknown) {
  if (typeof value !== "string") return value;
  return value.replace(/(:\/\/)[^/?#]*@/g, "$1…@").replace(/[?#].*$/, "…");
}

export const settings = (intent: SettingsIntent) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    const { flags, command } = intent;
    if (!("key" in intent) || intent.operation === "get") {
      const { config, configPath } = yield* readConfig(flags.cwd);
      const sources = Object.fromEntries(
        Object.entries(config.registry.sources).map(([name, value]) => [name, display(value)]),
      );
      const visible = {
        install: config.install,
        resolve: config.resolve,
        registry: { ...config.registry, sources },
        plugins: config.plugins.map((p) => (typeof p === "string" ? display(p) : p.name)),
      };
      yield* prompt.info(terminalLabel("Configuration: " + (configPath ?? "built-in defaults")));
      if (intent.operation === "get") {
        let value: unknown = command === "registry" ? sources : visible;
        for (const key of command === "registry" ? [intent.key] : intent.key.split(".")) {
          if (!value || typeof value !== "object" || !Object.hasOwn(value, key))
            return yield* new ValidationError({
              message: "Unknown setting or alias: " + intent.key,
            });
          value = (value as Record<string, unknown>)[key];
        }
        yield* prompt.log(JSON.stringify(value, null, 2));
      } else if (command === "config") yield* prompt.log(JSON.stringify(visible, null, 2));
      else {
        if (!Object.keys(sources).length)
          yield* prompt.info("No registry aliases. Try regpick registry add ui ./registry.json");
        for (const [name, value] of Object.entries(sources))
          yield* prompt.log(terminalLabel(name + " → " + value));
      }
      return;
    }
    const plan = yield* prepareEdit(intent);
    yield* prompt.info(terminalLabel(plan.file));
    yield* prompt.log(
      terminalLabel(
        `${intent.key}: ${JSON.stringify(display(plan.old)) ?? "(no local value)"} → ${JSON.stringify(display(plan.value)) ?? "(remove local override)"}`,
      ),
    );
    if (flags.dryRun) return yield* prompt.info("Preview only. No configuration written.");
    if (!flags.yes) {
      if (!prompt.interactive)
        return yield* new ValidationError({
          message: "Preview with --dry-run, then use --yes to write in a non-interactive terminal.",
        });
      if (
        !(yield* prompt.confirm({
          message: "Apply this configuration change?",
          initialValue: false,
        }))
      )
        return yield* new UserCancelled({ message: "Configuration unchanged." });
    }
    yield* plan.write;
    yield* prompt.success("Saved local configuration.");
  });
