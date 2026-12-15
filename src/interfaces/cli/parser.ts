import path from "node:path";
import { parseArgs } from "node:util";
import { ValidationError } from "@/core/errors.js";
import type { CommandIntent } from "@/domain/models/intent.js";
import { isQualified, namespacePattern } from "@/domain/namespaces.js";
import { parseSelectedNames, validateUpdateSelection } from "@/domain/selection.js";

const options = {
  "max-rows": { type: "string" },
  offline: { type: "boolean" },
  cache: { type: "boolean" },
  json: { type: "boolean" },
  "dry-run": { type: "boolean" },
  diff: { type: "boolean" },
  check: { type: "boolean" },
  bases: { type: "boolean" },
  typecheck: { type: "boolean" },
  tsconfig: { type: "string" },
  explain: { type: "boolean" },
  cwd: { type: "string" },
  yes: { type: "boolean", short: "y" },
  all: { type: "boolean", short: "a" },
  force: { type: "boolean", short: "f" },
  overwrite: { type: "boolean" },
  "http-only": { type: "boolean" },
  "no-save-base": { type: "boolean" },
  "save-base": { type: "boolean" },
  portable: { type: "boolean" },
  from: { type: "string" },
  merge: { type: "boolean" },
  "expect-plan": { type: "string" },
  candidate: { type: "string" },
  format: { type: "string" },
  type: { type: "string" },
  registry: { type: "string" },
  exclude: { type: "string", multiple: true },
  select: { type: "string" },
  components: { type: "string" },
  help: { type: "boolean", short: "h" },
} as const;

export type OptionName = keyof typeof options;

const basicPreview = ["dry-run"] as const;
const filePreviews = [...basicPreview, "diff"] as const;
export const updatePreviews = [...filePreviews, "check", "explain", "typecheck"] as const;
const previewFlags = updatePreviews.map((name) => "--" + name).join(", ");

export const supportedOptions: Record<CommandIntent["command"], readonly OptionName[]> = {
  completion: [],
  review: ["candidate", "offline", "check", "format", "max-rows"],
  conflicts: ["offline", "json", "check", "registry", "exclude", "merge"],
  cache: ["json", "yes", "http-only"],
  doctor: ["bases", "json"],
  status: ["json"],
  add: [
    "save-base",
    "no-save-base",
    "portable",
    "cache",
    "offline",
    ...filePreviews,
    "typecheck",
    "tsconfig",
    "yes",
    "all",
    "overwrite",
    "select",
    "components",
    "json",
  ],
  track: ["bases", "portable", "from", ...filePreviews, "json", "yes", "offline", "cache"],
  init: ["yes", "force"],
  create: ["type", "dry-run", "yes"],
  config: ["dry-run", "yes"],
  registry: ["dry-run", "yes"],
  list: ["cache", "offline", "json"],
  validate: ["cache", "offline", "format", "registry", "select", "components", "json"],
  remove: ["registry", "yes", ...basicPreview, "json"],
  pack: ["force", "format", "registry", "select", "components"],
  update: [
    "save-base",
    "portable",
    "merge",
    "expect-plan",
    "candidate",
    "cache",
    "offline",
    ...updatePreviews,
    "tsconfig",
    "yes",
    "all",
    "overwrite",
    "json",
    "registry",
    "exclude",
  ],
};

function parseOptions(args: string[]) {
  try {
    return parseArgs({ args, options, strict: true, allowPositionals: true });
  } catch (error) {
    throw new ValidationError({ message: error instanceof Error ? error.message : String(error) });
  }
}

function isCommand(value: string): value is CommandIntent["command"] {
  return Object.hasOwn(supportedOptions, value);
}

export const previewCommands = new Set(["add", "track", "update", "remove"]);

export const commandNames = [...Object.keys(supportedOptions), "demo", "preview", "help"];
export const valueOptions = Object.entries(options)
  .filter(([, spec]) => spec.type === "string")
  .map(([name]) => "--" + name);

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

export function helpCommand(args: string[]) {
  const [name, topic] = parseOptions(args).positionals;
  if (name === "help") {
    if (topic === "demo" || topic === "start" || topic === "preview" || isCommand(topic))
      return topic;
    return undefined;
  }
  if (name === "preview") return previewCommands.has(topic) && isCommand(topic) ? topic : "preview";
  return name === "demo" || isCommand(name) ? name : undefined;
}

export function parseCliArgs(
  args: string[],
  interactive = true,
  ci = process.env.CI,
): CommandIntent | null {
  const { values, positionals } = parseOptions(args);
  if (positionals[0] === "help") {
    if (positionals.length > 2 || (positionals.length === 2 && !helpCommand(args)))
      throw new ValidationError({
        message:
          "Use regpick help start or regpick help <command>. Run regpick --help for the list.",
      });
    return null;
  }
  if (positionals[0] === "preview") {
    if (positionals.length === 1 || values.help) return null;
    positionals.shift();
    if (!previewCommands.has(positionals[0]))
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
  const { yes, all, force, overwrite, json } = values;
  if (values.offline && values.cache)
    throw new ValidationError({
      message: "Choose --cache for online use or --offline for cached reads.",
    });
  if (
    (command === "pack" || command === "validate") &&
    values.registry &&
    (values.format !== "shadcn" || !namespacePattern.test(values.registry))
  )
    throw new ValidationError({
      message: "Use --registry @namespace with a built directory and --format shadcn.",
    });
  let selection: string[] | undefined;
  if ((command === "pack" || command === "validate") && (values.select || values.components)) {
    selection = [
      ...new Set([...parseSelectedNames(values.select), ...parseSelectedNames(values.components)]),
    ];
    if (values.format !== "shadcn" || !selection.length)
      throw new ValidationError({
        message: "Use --select name[,name] with a built directory and --format shadcn.",
      });
  }
  if (values.tsconfig && !values.typecheck)
    throw new ValidationError({ message: "Use --tsconfig with --typecheck to preview changes." });
  const network = { cache: values.cache, offline: values.offline };
  const preview = {
    ...network,
    saveBase: values["save-base"] || values.merge || values.portable,
    portable: values.portable,
    json,
    dryRun: values.bases || updatePreviews.some((name) => values[name]) || undefined,
    diff: values.diff,
    check: values.check,
    typecheck: values.tsconfig ?? values.typecheck,
  };
  if (
    json &&
    (command === "add" || command === "update" || command === "remove" || command === "track") &&
    !preview.dryRun
  )
    throw new ValidationError({
      message: `Use ${command} --dry-run with --json to preview changes.`,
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
      const guided = interactive && (!ci || ci === "false") && !yes;
      const plugin = values.type;
      if (
        (source !== undefined && source !== "registry" && source !== "plugin") ||
        rest.length > 1 ||
        (rest.length && !rest[0].trim()) ||
        (plugin !== undefined &&
          (source !== "plugin" ||
            (plugin !== "source" && plugin !== "transform" && plugin !== "resource"))) ||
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
      if ((source === undefined || source === read) && !rest.length && !yes && !flags.dryRun)
        return { command, operation: read, flags };
      const [key, value] = rest;
      if (key?.trim() && rest.length === 1) {
        if (source === "get" && !yes && !flags.dryRun)
          return { command, operation: source, key, flags };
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
    case "conflicts": {
      const flags = { cwd, json, offline: values.offline, check: values.check };
      if (source === "add") {
        const [registry, ...names] = rest;
        if (!registry?.trim() || !names.length || values.registry || values.exclude || values.merge)
          throw new ValidationError({
            message:
              "Use conflicts add <registry> <components...> without --registry, --exclude or --merge.",
          });
        return {
          command,
          flags,
          request: { kind: "add", registry, components: [...new Set(names)] },
        };
      }
      if (source !== "update")
        throw new ValidationError({ message: "Expected conflicts update or conflicts add." });
      if (values.exclude?.some((value) => !parseSelectedNames(value).length))
        throw new ValidationError({ message: "Expected component names for --exclude." });
      return {
        command,
        flags,
        request: {
          kind: "update",
          ...(rest.length && { components: [...new Set(rest)] }),
          ...(values.registry && { registry: values.registry }),
          ...(values.exclude && {
            exclude: [...new Set(values.exclude.flatMap(parseSelectedNames))],
          }),
          ...(values.merge && { merge: true }),
        },
      };
    }
    case "cache":
      if (rest.length || (source !== "list" && source !== "clean"))
        throw new ValidationError({ message: "Expected cache list or cache clean." });
      if ((source === "list" && (yes || values["http-only"])) || (source === "clean" && json))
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
      if (rest.length)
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
    case "track": {
      if (!source || (!isQualified(source) && !rest.length) || rest.some((name) => !name.trim()))
        throw new ValidationError({
          message: "Expected track @namespace/item or track <registry> <components...>.",
        });
      if (!interactive && !yes && !preview.dryRun)
        throw new ValidationError({
          message: "Review track --dry-run, then use --yes to record the verified files.",
        });
      return {
        command,
        source,
        flags: {
          cwd,
          yes,
          json,
          from: values.from,
          bases: values.bases,
          portable: values.portable,
          components: [...new Set(rest)],
          ...network,
          dryRun: preview.dryRun,
          diff: values.diff,
        },
      };
    }
    case "add": {
      if (!source) throw new ValidationError({ message: "Missing registry source for 'add'." });
      const components = [
        ...rest,
        ...parseSelectedNames(values.components),
        ...parseSelectedNames(values.select),
      ];
      if (all && (components.length || isQualified(source)))
        throw new ValidationError({ message: "Choose either --all or specific components." });
      if (!components.length && (values.select || values.components))
        throw new ValidationError({ message: "Expected a non-empty list of component names." });
      if ((!interactive || json) && !all && !components.length && !isQualified(source))
        throw new ValidationError({
          message: "Specify component names or use --all for a non-interactive add.",
        });
      if (!interactive && !yes && !preview.dryRun)
        throw new ValidationError({
          message:
            "Review add --dry-run, then use --yes for a non-interactive install. Use --overwrite to replace conflicting files.",
        });
      if (values["no-save-base"] && preview.saveBase)
        throw new ValidationError({ message: "Choose --no-save-base, --save-base or --portable." });
      const autoBase =
        interactive &&
        (!ci || ci === "false") &&
        !yes &&
        !preview.dryRun &&
        !preview.saveBase &&
        !values["no-save-base"];
      return {
        command,
        source,
        flags: {
          cwd,
          yes,
          all,
          overwrite,
          components,
          ...preview,
          ...(autoBase && { autoBase: true }),
        },
      };
    }
    case "pack":
      if (!source || rest.length > 1)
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
    case "remove": {
      const components = [...new Set(positionals.slice(1))];
      if (!components.length || components.some((name) => !name.trim()))
        throw new ValidationError({ message: "Expected remove <component> [components...]." });
      return {
        command,
        flags: { cwd, components, registry: values.registry, yes, json, dryRun: preview.dryRun },
      };
    }
    case "update": {
      const guidedUpdate = args.length === 1 && interactive && (!ci || ci === "false");
      const components = [...new Set(positionals.slice(1))];
      if (components.some((name) => !name.trim()))
        throw new ValidationError({ message: "Expected a non-empty component name." });
      if (all && components.length)
        throw new ValidationError({ message: "Choose either --all or specific components." });
      if (values.exclude?.some((value) => !parseSelectedNames(value).length))
        throw new ValidationError({ message: "Expected component names for --exclude." });
      const exclude = [...new Set(values.exclude?.flatMap(parseSelectedNames))];
      validateUpdateSelection(components, exclude, values);
      if (values.candidate && (!preview.dryRun || !values.registry))
        throw new ValidationError({
          message: `Use --candidate with --registry and a read-only preview flag (${previewFlags}).`,
        });
      const expectPlan = values["expect-plan"];
      if (expectPlan !== undefined) {
        if (!/^[a-f0-9]{64}$/.test(expectPlan))
          throw new ValidationError({
            message: "Expected a 64-character lowercase SHA-256 identifier for --expect-plan.",
          });
        if (preview.dryRun)
          throw new ValidationError({
            message: `Use --expect-plan when applying a reviewed update, without preview flags (${previewFlags}).`,
          });
        if (!interactive && !yes)
          throw new ValidationError({
            message:
              "Use --yes to approve a reviewed update in a non-interactive terminal. --expect-plan only checks the plan.",
          });
      }
      return {
        command,
        flags: {
          cwd,
          yes,
          all,
          overwrite,
          merge: guidedUpdate || values.merge,
          ...(guidedUpdate && { guidedUpdate: true }),
          explain: values.explain,
          expectPlan,
          candidate: values.candidate,
          components,
          registry: values.registry,
          exclude,
          ...preview,
        },
      };
    }
  }
}
