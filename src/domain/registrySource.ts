export function resolveRegistrySource(input: string, sources: Record<string, string>): string {
  return Object.hasOwn(sources, input) && sources[input] ? sources[input] : input;
}
