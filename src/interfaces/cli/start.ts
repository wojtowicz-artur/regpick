import { Effect } from "effect";
import { existsSync } from "node:fs";
import { ValidationError } from "@/core/errors.js";
import { isQualified } from "@/domain/namespaces.js";
import { LOCKFILE_NAME } from "@/domain/models/state.js";
import { PromptPort } from "../prompt/port.js";

export function needsMenu(args: string[], interactive: boolean, ci: string | undefined) {
  return (
    interactive &&
    (!ci || ci === "false") &&
    (!args.length || (args.length === 1 && (args[0] === "add" || args[0] === "track")))
  );
}

export const start = (
  direct: "add" | "track" | undefined,
  exists: (file: string) => boolean = existsSync,
) =>
  Effect.gen(function* () {
    const prompt = yield* PromptPort;
    const project = exists(LOCKFILE_NAME);
    const shadcn = exists("components.json");
    const catalog = exists("registry.json");
    const action =
      direct ??
      (yield* prompt.select({
        message: project
          ? "Regpick lockfile found. What would you like to do?"
          : "Get started with Regpick",
        options: [
          ...(project
            ? [
                { value: "status", label: "Check local files" },
                { value: "update", label: "Review and apply updates" },
                { value: "preview-update", label: "Preview updates and merges", hint: "read only" },
                { value: "doctor", label: "Check project health and originals" },
              ]
            : [{ value: "demo", label: "Try an offline demo", hint: "temporary project" }]),
          { value: "add", label: "Install components" },
          { value: "track", label: "Review and track existing files" },
          ...(catalog ? [{ value: "validate", label: "Validate ./registry.json" }] : []),
          { value: "pack", label: "Learn how to build a registry" },
          { value: "init", label: "Configure Regpick", hint: "optional, separate from shadcn" },
          ...(project ? [{ value: "demo", label: "Try an offline demo" }] : []),
          { value: "help", label: "Show all commands" },
        ],
      }));
    switch (action) {
      case "update":
        return ["update"];
      case "preview-update":
        return ["preview", "update", "--merge", "--diff"];
      case "doctor":
        return ["doctor", "--bases"];
      case "validate":
        return ["validate", "./registry.json"];
      case "pack":
        return ["help", "pack"];
      case "help":
        return ["--help"];
      case "add":
      case "track":
        break;
      default:
        return [action];
    }
    const kind = yield* prompt.select({
      message: "Choose a registry source",
      options: [
        ...(action === "track" && shadcn
          ? [{ value: "scan", label: "Find shadcn files in the configured UI directory" }]
          : []),
        ...(catalog ? [{ value: "catalog", label: "./registry.json" }] : []),
        { value: "local", label: "Local directory or JSON file" },
        { value: "url", label: "Registry URL or configured alias" },
        {
          value: "shadcn",
          label: "shadcn component",
          hint: shadcn ? "components.json found" : "requires components.json",
        },
      ],
    });
    if (kind === "scan") return ["track"];
    if (kind === "shadcn" && !shadcn) {
      yield* prompt.info(
        "Set up shadcn in your app first (npx shadcn@latest init). Regpick init only creates Regpick configuration.",
      );
      return ["help", "start"];
    }
    const source =
      kind === "catalog"
        ? "./registry.json"
        : (yield* prompt.text({
            message:
              kind === "shadcn"
                ? "Component name (button or @team/button)"
                : kind === "local"
                  ? "Registry path"
                  : "Registry URL or alias",
          })).trim();
    if (!source)
      return yield* new ValidationError({
        message: "Enter a registry source or try regpick demo.",
      });
    const target = kind === "shadcn" && !source.startsWith("@") ? "@shadcn/" + source : source;
    if (action === "track") {
      const names = isQualified(target)
        ? []
        : (yield* prompt.text({ message: "Component names, separated by spaces" }))
            .trim()
            .split(/\s+/);
      if (names[0] === "")
        return yield* new ValidationError({ message: "Enter at least one component name." });
      return ["preview", "track", "--", target, ...names];
    }
    const mode = yield* prompt.select({
      message: "How should Regpick handle the installation?",
      options: [
        { value: "preview", label: "Preview changes only" },
        { value: "save", label: "Install and save private originals for merges" },
        { value: "portable", label: "Install with shared originals in .regpick/bases" },
        { value: "install", label: "Install without new private originals" },
      ],
    });
    return [
      "add",
      mode === "preview"
        ? "--diff"
        : mode === "save"
          ? "--save-base"
          : mode === "portable"
            ? "--portable"
            : "--no-save-base",
      "--",
      target,
    ];
  });
