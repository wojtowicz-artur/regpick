import { Schema as S } from "effect";

// Native definitions target only explicitly enabled, portable project paths.
export const cssTarget = S.String.check(
  S.isPattern(/^(?!(?:.*\/)?node_modules\/)(?:[a-z0-9][a-z0-9_-]*\/)*[a-z0-9][a-z0-9_-]*\.css$/u),
);

export const cssSelector = S.Literals([":root", ".dark", "@theme"]);

export const cssVariableFields = {
  selector: cssSelector,
  name: S.String.check(S.isPattern(/^--[a-zA-Z][\w-]*$/u)),
  value: S.String.check(S.makeFilter(validCssValue)),
};

// Support a deliberately small value grammar. A registry can supply color, motion and
// dimension tokens, never additional declarations, URLs or arbitrary functions.
export function validCssValue(value: string) {
  if (
    !value ||
    value.length > 512 ||
    value !== value.trim() ||
    !/^[a-zA-Z0-9_.,%#() +\-/]+$/.test(value) ||
    value.includes("//")
  )
    return false;
  let depth = 0;
  for (const token of value.match(/[a-zA-Z0-9_-]*\(|\)/g) ?? []) {
    if (token === ")") {
      if (--depth < 0) return false;
    } else if (
      ++depth > 8 ||
      !/^(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color-mix|light-dark|cubic-bezier|steps|linear|var|calc|min|max|clamp)\($/i.test(
        token,
      )
    )
      return false;
  }
  return depth === 0;
}
