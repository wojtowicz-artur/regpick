import path from "node:path";
import { ValidationError } from "@/core/errors.js";
import type { CommandIntent } from "@/domain/models/intent.js";
import { namespacePattern } from "@/domain/namespaces.js";
import {
  componentNames,
  helpTopic,
  isCommand,
  isPreviewCommand,
  parseOptions,
  rejectedOptions,
  supportedOptions,
  commandNames,
} from "./options.js";
import { projectArgs } from "./projectArgs.js";

// Only suggest a unique one-edit match. Never reinterpret the user's command.
function suggestion(input: string) {
  if (!/^[a-z]{2,16}$/.test(input)) return "";
  const matches = commandNames.filter((name) => {
    if (Math.abs(input.length - name.length) > 1) return false;
    let i = 0;
    while (i < input.length && input[i] === name[i]) i++;
    if (input.length !== name.length)
      return (
        input.slice(i + Number(input.length > name.length)) ===
        name.slice(i + Number(name.length > input.length))
      );
    return (
      input.slice(i + 1) === name.slice(i + 1) ||
      (input[i] === name[i + 1] &&
        input[i + 1] === name[i] &&
        input.slice(i + 2) === name.slice(i + 2))
    );
  });
  return matches.length === 1 ? ` Did you mean regpick ${matches[0]}?` : "";
}

export function parseCliArgs(
  args: string[],
  interactive = true,
  ci = process.env.CI,
): CommandIntent | null {
  const { values, positionals } = parseOptions(args);
  if (positionals[0] === "help") {
    if (positionals.length > 2 || (positionals.length === 2 && !helpTopic(positionals)))
      throw new ValidationError({
        message:
          "Use regpick help start or regpick help <command>. Run regpick --help for the list.",
      });
    return null;
  }
  if (positionals[0] === "preview") {
    if (positionals.length === 1 || values.help) return null;
    positionals.shift();
    if (!isPreviewCommand(positionals[0]))
      throw new ValidationError({
        message: "Use regpick preview with add, track, update or remove.",
      });
    values["dry-run"] = true;
  }
  const [command, source, ...rest] = positionals;
  if (!command || values.help) return null;
  if (command === "demo")
    throw new ValidationError({ message: "Run regpick demo without options or arguments." });
  if (!isCommand(command))
    throw new ValidationError({
      message: `Unknown command: ${command}.${suggestion(command)} Run regpick --help for usage.`,
    });

  if (command === "review" && values.json)
    throw new ValidationError({
      message:
        "Use regpick review <projects.json> --candidate <release.json> --format json for the full readiness report. Omit --max-rows.",
    });
  const supported = new Set<string>(["cwd", "help", ...supportedOptions[command]]);
  for (const [option, value] of Object.entries(values)) {
    if (!supported.has(option))
      throw new ValidationError({
        message: `Unsupported option --${option} for ${command}. Run regpick help ${command}.`,
      });
    if (typeof value === "string" && !value.trim())
      throw new ValidationError({ message: `Expected a value for --${option}.` });
  }
  const cwd = path.resolve(values.cwd ?? ".");
  const { yes, force, json } = values;
  if (values.offline && values.cache)
    throw new ValidationError({
      message: "Choose --cache for online use or --offline for cached reads.",
    });
  const selection = values.select ? componentNames("select", [values.select]) : undefined;
  if (command === "pack" || command === "validate") {
    if (values.registry && (values.format !== "shadcn" || !namespacePattern.test(values.registry)))
      throw new ValidationError({
        message: "Use --registry @namespace with a built directory and --format shadcn.",
      });
    if (selection && values.format !== "shadcn")
      throw new ValidationError({
        message: "Use --select name[,name] with a built directory and --format shadcn.",
      });
  }
  if (values.tsconfig && !values.typecheck)
    throw new ValidationError({ message: "Use --tsconfig with --typecheck to preview changes." });
  const network = { cache: values.cache, offline: values.offline };
  const guided = interactive && (!ci || ci === "false") && !yes;
  if (isPreviewCommand(command) || command === "conflicts")
    return projectArgs(command, positionals.slice(1), values, {
      cwd,
      interactive,
      guided,
      bare: args.length === 1,
      selection,
    });
  switch (command) {
    case "completion":
      if ((source !== "bash" && source !== "zsh") || rest.length)
        throw new ValidationError({
          message: "Use regpick completion bash or regpick completion zsh.",
        });
      return { command, shell: source, flags: { cwd } };
    case "review": {
      const format = values.format ?? "markdown";
      const limit = values["max-rows"];
      if (
        !source?.trim() ||
        rest.length ||
        !values.candidate ||
        (format !== "json" && format !== "markdown")
      )
        throw new ValidationError({
          message:
            "Use regpick review projects.json --candidate release.json [--format markdown|json].",
        });
      if (
        limit !== undefined &&
        (format !== "markdown" ||
          !/^[1-9][0-9]*$/.test(limit) ||
          !Number.isSafeInteger(Number(limit)))
      )
        throw new ValidationError({
          message: "Use --max-rows with a positive integer for Markdown only.",
        });
      return {
        command,
        roster: source,
        flags: {
          cwd,
          candidate: values.candidate,
          offline: values.offline,
          check: values.check,
          format,
          maxRows: limit ? Number(limit) : undefined,
        },
      };
    }
    case "create": {
      const plugin = values.type;
      if (
        (source !== undefined && source !== "registry" && source !== "plugin") ||
        (source ? rejectedOptions(command, source, values) : plugin !== undefined) ||
        rest.length > 1 ||
        (rest.length && !rest[0].trim()) ||
        (plugin !== undefined &&
          plugin !== "source" &&
          plugin !== "transform" &&
          plugin !== "resource") ||
        (!guided && (!source || !rest.length || (source === "plugin" && !plugin)))
      )
        throw new ValidationError({
          message:
            "Use regpick create registry <name> or regpick create plugin <name> --type source|transform|resource. Run regpick help create.",
        });
      return {
        command,
        kind: source,
        name: rest[0],
        plugin,
        flags: { cwd, yes, dryRun: values["dry-run"], guided },
      };
    }
    case "config":
    case "registry": {
      const flags = { cwd, yes, dryRun: values["dry-run"] };
      const read = command === "config" ? "show" : "list";
      if (rejectedOptions(command, source ?? read, values))
        throw new ValidationError({
          message: `Invalid ${command} arguments. Run regpick help ${command}.`,
        });
      if ((source === undefined || source === read) && !rest.length)
        return { command, operation: read, flags };
      const [key, value] = rest;
      if (key?.trim() && rest.length === 1) {
        if (source === "get") return { command, operation: source, key, flags };
        if (
          (command === "config" && source === "unset") ||
          (command === "registry" && source === "remove")
        )
          return { command, operation: source, key, flags };
      }
      if (
        key?.trim() &&
        value?.trim() &&
        rest.length === 2 &&
        (source === "set" || (command === "registry" && source === "add"))
      )
        return { command, operation: source, key, value, flags };
      throw new ValidationError({
        message: `Invalid ${command} arguments. Run regpick help ${command}.`,
      });
    }
    case "cache":
      if (rest.length || (source !== "list" && source !== "clean"))
        throw new ValidationError({ message: "Expected cache list or cache clean." });
      if (rejectedOptions(command, source, values))
        throw new ValidationError({
          message: "Use cache list [--json] or cache clean [--http-only] [--yes].",
        });
      return {
        command,
        operation: source,
        flags: { cwd, json, yes, httpOnly: values["http-only"] },
      };
    case "status":
    case "doctor":
      if (source !== undefined)
        throw new ValidationError({ message: `Run ${command} without arguments.` });
      return { command, flags: { cwd, json, ...(values.bases && { bases: true }) } };
    case "init":
      if (source !== undefined)
        throw new ValidationError({ message: "Use init --cwd to select a project directory." });
      return { command, flags: { cwd, yes, force } };
    case "list":
      if (rest.length || (source !== undefined && !source.trim()))
        throw new ValidationError({ message: "Expected at most one registry for list." });
      return { command, source, flags: { cwd, json, ...network } };
    case "validate":
      if (!source?.trim() || rest.length)
        throw new ValidationError({ message: "Expected validate <registry-name-or-url>." });
      if (values.format !== undefined) {
        if (values.format !== "shadcn" || values.cache)
          throw new ValidationError({
            message: "Use validate <file.json|directory> --format shadcn without --cache.",
          });
        return {
          command,
          source,
          flags: {
            cwd,
            json,
            format: "shadcn",
            components: selection,
            registry: values.registry,
            offline: true,
          },
        };
      }
      return { command, source, flags: { cwd, json, ...network } };
    case "pack":
      if (!source?.trim() || rest.length > 1 || (rest.length && !rest[0].trim()))
        throw new ValidationError({ message: "Expected pack <directory> [manifest.json]." });
      if (values.format !== undefined) {
        if (values.format !== "shadcn")
          throw new ValidationError({
            message: "Use pack <directory> [release.json] --format shadcn.",
          });
        return {
          command,
          source,
          output: rest[0] ?? "release.json",
          flags: { cwd, force, format: "shadcn", components: selection, registry: values.registry },
        };
      }
      return {
        command,
        source,
        output: rest[0] ?? path.join(source, "registry.json"),
        flags: { cwd, force },
      };
  }
}
