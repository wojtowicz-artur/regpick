// All items in a components.json graph share the same source. The qualified
// name is part of each record and each dependency edge (including @shadcn).
export const componentsSource = "components://shadcn";
export const namespacePattern = /^@[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
export const itemPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

export function namespaceOf(value: string) {
  const [scope, name, ...extra] = value.split("/");
  return !extra.length &&
    namespacePattern.test(scope) &&
    (name === undefined || itemPattern.test(name))
    ? scope
    : undefined;
}

export function isQualified(value: string) {
  return value.includes("/") && !!namespaceOf(value);
}

export function installedNameMatches(source: string | undefined, name: string, selection: string) {
  return (
    name === selection ||
    (source === componentsSource && !selection.startsWith("@") && name.endsWith("/" + selection))
  );
}
