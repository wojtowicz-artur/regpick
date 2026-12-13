import type { PropertyResource } from "@/domain/resources.js";
import type { JsonPropertyChange } from "@/domain/models/results.js";
import { ValidationError } from "@/core/errors.js";
import { decideMember } from "./members.js";

export type LocalProperty = { raw: string; value: unknown };
export type PropertyDecision = {
  change: JsonPropertyChange;
  managed: boolean;
  write?: string | null;
};

export function decideProperty(
  resource: PropertyResource,
  local?: LocalProperty,
): PropertyDecision | ValidationError {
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
  const { managed, write, ...change } = decision;
  return { change: { path, pointer, ...change }, managed, write };
}
