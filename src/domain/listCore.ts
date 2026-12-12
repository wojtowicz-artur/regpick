import { resolveRegistrySource } from "./registrySource.js";

export function resolveListSourceDecision(
  providedInput: string | undefined,
  registries: Record<string, string>,
): { source: string | null; requiresPrompt: boolean } {
  const input = providedInput || Object.keys(registries)[0];
  return input
    ? { source: resolveRegistrySource(input, registries), requiresPrompt: false }
    : { source: null, requiresPrompt: true };
}
