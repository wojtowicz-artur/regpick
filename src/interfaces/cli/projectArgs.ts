import { ValidationError } from "@/core/errors.js";
import type { CommandIntent } from "@/domain/models/intent.js";
import { isQualified } from "@/domain/namespaces.js";
import { validateUpdateSelection } from "@/domain/selection.js";
import {
  componentNames,
  previewOptions,
  rejectedOptions,
  type OptionValues,
  type PreviewCommand,
} from "./options.js";

const previewFlags = previewOptions.update.map((name) => "--" + name).join(", ");

function names(items: string[]) {
  if (items.some((name) => !name.trim()))
    throw new ValidationError({ message: "Expected a non-empty component name." });
  return [...new Set(items)];
}

function updateSelection(items: string[], values: OptionValues) {
  const components = names(items);
  if (values.all && components.length)
    throw new ValidationError({ message: "Choose either --all or specific components." });
  const exclude = componentNames("exclude", values.exclude ?? []);
  validateUpdateSelection(components, exclude, values);
  return { components, exclude };
}

export function projectArgs(
  command: PreviewCommand | "conflicts",
  args: string[],
  values: OptionValues,
  {
    cwd,
    interactive,
    guided,
    bare,
    selection,
  }: {
    cwd: string;
    interactive: boolean;
    guided: boolean;
    bare: boolean;
    selection?: string[];
  },
): Extract<CommandIntent, { command: PreviewCommand | "conflicts" }> {
  const [source, ...rest] = args;
  const { yes, all, overwrite, json } = values;
  if (command === "conflicts") {
    const flags = { cwd, json, offline: values.offline, check: values.check };
    if (source === "add") {
      const [registry, ...items] = rest;
      if (!registry?.trim() || !items.length || rejectedOptions(command, source, values))
        throw new ValidationError({
          message:
            "Use conflicts add <registry> <components...> without --registry, --exclude or --merge.",
        });
      return {
        command,
        flags,
        request: { kind: "add", registry, components: names(items) },
      };
    }
    if (source !== "update")
      throw new ValidationError({ message: "Expected conflicts update or conflicts add." });
    const { components, exclude } = updateSelection(rest, values);
    return {
      command,
      flags,
      request: {
        kind: "update",
        ...(components.length && { components }),
        ...(values.registry && { registry: values.registry }),
        ...(exclude.length && { exclude }),
        ...(values.merge && { merge: true }),
      },
    };
  }
  const network = { cache: values.cache, offline: values.offline };
  const preview = {
    ...network,
    saveBase: values["save-base"] || values.merge || values.portable,
    portable: values.portable,
    json,
    dryRun: previewOptions[command].some((name) => values[name]) || undefined,
    diff: values.diff,
    check: values.check,
    typecheck: values.tsconfig ?? values.typecheck,
  };

  if (json && !preview.dryRun)
    throw new ValidationError({
      message: `Use ${command} --dry-run with --json to preview changes.`,
    });
  switch (command) {
    case "track": {
      if (
        !source?.trim() ||
        (!isQualified(source) && !rest.length) ||
        rest.some((name) => !name.trim())
      )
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
      if (!source?.trim())
        throw new ValidationError({ message: "Missing registry source for 'add'." });
      const components = names([...rest, ...(selection ?? [])]);
      if (all && (components.length || isQualified(source)))
        throw new ValidationError({ message: "Choose either --all or specific components." });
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
      const autoBase = guided && !preview.dryRun && !preview.saveBase && !values["no-save-base"];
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
    case "remove": {
      const components = [...new Set(args)];
      if (!components.length || components.some((name) => !name.trim()))
        throw new ValidationError({ message: "Expected remove <component> [components...]." });
      return {
        command,
        flags: { cwd, components, registry: values.registry, yes, json, dryRun: preview.dryRun },
      };
    }
    case "update": {
      const guidedUpdate = bare && guided;
      const { components, exclude } = updateSelection(args, values);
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
