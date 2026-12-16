import { parseArgs } from "node:util";
import { ValidationError } from "@/core/errors.js";
import type { CommandIntent } from "@/domain/models/intent.js";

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
  help: { type: "boolean", short: "h" },
} as const;

export type OptionName = keyof typeof options;

const basicPreview = ["dry-run"] as const;
const filePreviews = [...basicPreview, "diff"] as const;
// These flags suppress execution only for the corresponding project command.
// In particular, --check on review/conflicts and --bases on doctor are unrelated.
export const previewOptions = {
  add: [...filePreviews, "typecheck"],
  track: ["bases", ...filePreviews],
  update: [...filePreviews, "check", "explain", "typecheck"],
  remove: basicPreview,
} as const satisfies Partial<Record<CommandIntent["command"], readonly OptionName[]>>;
export type PreviewCommand = keyof typeof previewOptions;
export const isPreviewCommand = (command: string): command is PreviewCommand =>
  Object.hasOwn(previewOptions, command);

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
    ...previewOptions.add,
    "tsconfig",
    "yes",
    "all",
    "overwrite",
    "select",
    "json",
  ],
  track: ["bases", "portable", "from", ...filePreviews, "json", "yes", "offline", "cache"],
  init: ["yes", "force"],
  create: ["type", "dry-run", "yes"],
  config: ["dry-run", "yes"],
  registry: ["dry-run", "yes"],
  list: ["cache", "offline", "json"],
  validate: ["cache", "offline", "format", "registry", "select", "json"],
  remove: ["registry", "yes", ...previewOptions.remove, "json"],
  pack: ["force", "format", "registry", "select"],
  update: [
    "save-base",
    "portable",
    "merge",
    "expect-plan",
    "candidate",
    "cache",
    "offline",
    ...previewOptions.update,
    "tsconfig",
    "yes",
    "all",
    "overwrite",
    "json",
    "registry",
    "exclude",
  ],
};

export function parseOptions(args: string[]) {
  try {
    const parsed = parseArgs({ args, options, strict: true, allowPositionals: true, tokens: true });
    const seen = new Set<OptionName>();
    for (const token of parsed.tokens) {
      if (token.kind !== "option") continue;
      const spec = options[token.name];
      if (spec.type !== "string" || "multiple" in spec) continue;
      if (seen.has(token.name)) throw new Error(`Specify --${token.name} only once.`);
      seen.add(token.name);
    }
    return parsed;
  } catch (error) {
    throw new ValidationError({ message: error instanceof Error ? error.message : String(error) });
  }
}

export function isCommand(value: string): value is CommandIntent["command"] {
  return Object.hasOwn(supportedOptions, value);
}

export const commandNames = [...Object.keys(supportedOptions), "demo", "preview", "help"];
export const valueOptions = Object.entries(options)
  .filter(([, spec]) => spec.type === "string")
  .map(([name]) => "--" + name);

export function helpTopic([name, topic]: string[]) {
  if (name === "help") {
    if (topic === "demo" || topic === "start" || topic === "preview" || isCommand(topic))
      return topic;
    return undefined;
  }
  if (name === "preview") return isPreviewCommand(topic) ? topic : "preview";
  return name === "demo" || isCommand(name) ? name : undefined;
}

export function componentNames(option: "select" | "exclude", lists: string[]) {
  const names = lists.flatMap((list) => list.split(",").map((name) => name.trim()));
  if (names.includes(""))
    throw new ValidationError({ message: `Expected component names for --${option}.` });
  return [...new Set(names)];
}

export type OptionValues = ReturnType<typeof parseOptions>["values"];

// A subcommand inherits the command's options except the ones listed here.
// Completion and validation consult the same exclusions.
const readOnly = ["yes", "dry-run"] as const;
export const subcommands = {
  cache: { list: ["yes", "http-only"], clean: ["json"] },
  conflicts: { add: ["merge", "exclude", "registry"], update: [] },
  create: { registry: ["type"], plugin: [] },
  config: { show: readOnly, get: readOnly, set: [], unset: [] },
  registry: { list: readOnly, get: readOnly, add: [], set: [], remove: [] },
} as const satisfies Partial<
  Record<CommandIntent["command"], Record<string, readonly OptionName[]>>
>;

export function rejectedOptions(
  command: keyof typeof subcommands,
  operation: string,
  values: OptionValues,
) {
  const routes: Record<string, readonly OptionName[]> = subcommands[command];
  return (
    Object.hasOwn(routes, operation) && routes[operation].some((flag) => values[flag] !== undefined)
  );
}
