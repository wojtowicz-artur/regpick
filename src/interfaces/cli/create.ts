import { createRequire } from "node:module";
import { Effect } from "effect";
import { UserCancelled, ValidationError } from "@/core/errors.js";
import type { CreateIntent } from "@/domain/models/intent.js";
import { starterFiles } from "@/domain/starters.js";
import { prepareStarter } from "@/execution/starter.js";
import { PromptPort } from "../prompt/port.js";
import { terminalLabel } from "../terminal.js";

export const createProject = (intent: CreateIntent) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    const { flags } = intent;
    const guided = flags.guided && prompt.interactive;
    if (!guided && (!intent.kind || !intent.name || (intent.kind === "plugin" && !intent.plugin)))
      return yield* new ValidationError({
        message: "Specify a project name and template. Run regpick help create.",
      });
    const kind =
      intent.kind ??
      (yield* prompt.select({
        message: "What would you like to create?",
        options: [
          { value: "registry", label: "Registry", hint: "A manifest and a TypeScript utility" },
          { value: "plugin", label: "Plugin", hint: "An extension with a test and demo" },
        ],
      }));
    const template =
      kind === "registry"
        ? kind
        : (intent.plugin ??
          (yield* prompt.select({
            message: "Choose a plugin template",
            options: [
              {
                value: "source",
                label: "Source",
                hint: "Load a registry from a custom URL scheme",
              },
              {
                value: "transform",
                label: "Transform",
                hint: "Modify TypeScript files before installation",
              },
              { value: "resource", label: "Resource", hint: "Declare shared CSS and JSON values" },
            ],
          })));
    if (
      template !== "registry" &&
      template !== "transform" &&
      template !== "source" &&
      template !== "resource"
    )
      return yield* new ValidationError({ message: "Invalid project template." });
    const name =
      intent.name ??
      (yield* prompt.text({
        message: "New project directory",
        defaultValue: "my-" + template,
        placeholder: "my-" + template,
      })).trim();
    const { version } = createRequire(import.meta.url)("regpick/package.json") as {
      version: string;
    };
    const files = yield* Effect.try({
      try: () => starterFiles(template, name, version),
      catch: (cause) =>
        cause instanceof ValidationError
          ? cause
          : new ValidationError({ message: "Unable to prepare starter." }),
    });
    const plan = yield* prepareStarter(flags.cwd, name, files);
    yield* prompt.info(terminalLabel(`Create ${template} project in ${plan.directory}`));
    for (const file of Object.keys(files)) yield* prompt.log("  + " + file);
    yield* prompt.info(`Uses regpick@${version}. No dependencies will be installed.`);
    if (flags.dryRun) return yield* prompt.info("Preview only. No files written.");
    if (!flags.yes) {
      if (!guided)
        return yield* new ValidationError({
          message: "Preview with --dry-run, then pass --yes to create the project.",
        });
      if (!(yield* prompt.confirm({ message: "Create these files?", initialValue: false })))
        return yield* new UserCancelled({ message: "Project creation cancelled." });
    }
    yield* plan.write;
    yield* prompt.success("Created " + name + ".");
    yield* prompt.log(
      "Next steps from the project parent directory\n  cd " +
        name +
        "\n  npm install\n  npm test\n  npm run preview",
    );
  });
