import type { VariableResource } from "@/domain/resources.js";
import { decideMember, type MemberDecision } from "./members.js";
import { ValidationError } from "@/core/errors.js";

export type LocalDeclaration = {
  value: string;
  raw: string;
  important: boolean;
  position?: { line: number; column: number };
};

export function decideCss(
  resource: VariableResource,
  local?: LocalDeclaration,
): MemberDecision | ValidationError {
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
  if (decision) return decision;
  const location = local?.position
    ? `${path}:${local.position.line}:${local.position.column}`
    : path;
  const owners = next
    .map((c) => c.owner)
    .sort()
    .join(", ");
  const hint = !local
    ? "The tracked declaration is missing. Check its history before restoring it."
    : local.important
      ? "An !important declaration takes precedence. Review the local override."
      : previous[0]?.variable.managed
        ? "The managed declaration was edited locally. Compare it with the recorded original."
        : "This declaration belongs to the project. Reconcile its value with the requested token.";
  return new ValidationError({
    message: `Local CSS conflicts with cssVars at ${location} ${selector} ${name} (required by ${owners}). ${hint} --overwrite does not replace local CSS.`,
  });
}
