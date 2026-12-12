import { Effect } from "effect";
import { ValidationError } from "@/core/errors.js";
import type { AddFlags, RegistryItem } from "@/domain/models/index.js";

export function parseSelectedNames(rawSelectFlag: string | undefined): string[] {
  if (!rawSelectFlag) {
    return [];
  }

  return rawSelectFlag
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function validateUpdateSelection(
  components: string[],
  exclude: string[],
  flags: { merge?: boolean; overwrite?: boolean },
) {
  if (flags.merge && flags.overwrite)
    throw new ValidationError({ message: "Choose either --merge or --overwrite." });
  const excluded = new Set(exclude);
  const overlap = components.filter((name) => excluded.has(name));
  if (overlap.length)
    throw new ValidationError({
      message: `Cannot both update and exclude: ${overlap.join(", ")}.`,
    });
}

export function filterItemsByQuery(items: RegistryItem[], query: string): RegistryItem[] {
  if (!query) {
    return items;
  }

  const lowered = query.toLowerCase();
  return items.filter((item) => {
    return (
      item.name.toLowerCase().includes(lowered) ||
      (item.title || "").toLowerCase().includes(lowered) ||
      (item.description || "").toLowerCase().includes(lowered)
    );
  });
}

export function selectItemsFromFlags(
  items: RegistryItem[],
  { all, components }: Pick<AddFlags, "all" | "components">,
): Effect.Effect<RegistryItem[] | null, ValidationError> {
  if (all) return Effect.succeed(items);
  if (!components?.length) return Effect.succeed(null);

  const names = new Set(components);
  const selected = items.filter((item) => names.has(item.name));
  for (const item of selected) names.delete(item.name);
  if (names.size) {
    return Effect.fail(
      new ValidationError({ message: `Unknown components: ${[...names].join(", ")}` }),
    );
  }
  return Effect.succeed(selected);
}
