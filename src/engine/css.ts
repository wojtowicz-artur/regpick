import type { VariableResource } from "@/domain/resources.js";
import { decideMember } from "./members.js";
import type { CssVariableChange } from "@/domain/models/results.js";
import { ValidationError } from "@/core/errors.js";

export type LocalDeclaration = { value: string; raw: string; important: boolean };
export type CssDecision = { change: CssVariableChange; managed: boolean; write?: string | null };

export function decideCss(
  resource: VariableResource,
  local?: LocalDeclaration,
): CssDecision | ValidationError {
  const { path, selector, name, previous, next } = resource;
  const decision = decideMember(
    resource,
    local && {
      raw: local.raw,
      matchesOld: !local.important && local.value === previous[0]?.variable.value,
      matchesNext: !local.important && local.value === next[0]?.variable.value,
    },
    (value) => name + ": " + value + ";",
  );
  if (!decision)
    return new ValidationError({
      message: `Local CSS conflicts with cssVars at ${path} ${selector} ${name}. Review the declaration before retrying. --overwrite does not replace local CSS.`,
    });
  const { managed, write, ...change } = decision;
  return { change: { path, selector, name, ...change }, managed, write };
}
