import { validCssValue } from "@/domain/cssVariables.js";
export type CssVars = Partial<Record<"light" | "dark", Record<string, string>>>;

export function readCssVars(input: unknown): CssVars | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const result: CssVars = {};
  for (const [mode, tokens] of Object.entries(input)) {
    if (
      (mode !== "light" && mode !== "dark") ||
      !tokens ||
      typeof tokens !== "object" ||
      Array.isArray(tokens)
    )
      return;
    const entries: [string, string][] = [];
    for (const [name, value] of Object.entries(tokens)) {
      if (!/^[a-zA-Z][\w-]*$/.test(name) || typeof value !== "string" || !validCssValue(value))
        return;
      entries.push([name, value]);
    }
    if (entries.length)
      result[mode] = Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  }
  // The packed candidate digest must not depend on JSON property order.
  return {
    ...(result.light && { light: result.light }),
    ...(result.dark && { dark: result.dark }),
  };
}

export function declarations(vars: CssVars) {
  return (["light", "dark"] as const).flatMap((mode) => {
    const selector = mode === "light" ? (":root" as const) : (".dark" as const);
    return Object.entries(vars[mode] ?? {}).map(([key, value]) => ({
      selector,
      name: "--" + key,
      value,
    }));
  });
}
