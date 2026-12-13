import type { PropertyResource } from "@/domain/resources.js";
import { ValidationError } from "@/core/errors.js";
import { decideMember, type MemberDecision } from "./members.js";

export type LocalProperty = { raw: string; value: unknown };

export function decideProperty(
  resource: PropertyResource,
  local?: LocalProperty,
): MemberDecision | ValidationError {
  const { path, pointer, previous, next } = resource;
  const decision = decideMember(
    resource,
    local && {
      raw: local.raw,
      matchesOld: local.value === previous[0]?.property.value,
      matchesNext: local.value === next[0]?.property.value,
    },
    (value) => JSON.stringify(value),
  );
  if (!decision)
    return new ValidationError({
      message: `Local JSON conflicts with jsonProperties at ${path} ${pointer}. Review the property before retrying. --overwrite does not replace local JSON.`,
    });
  return decision;
}
