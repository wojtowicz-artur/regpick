// One set of choices for interactive selection and explicit CLI edits.
export const editableSettings = {
  "install.packageManager": ["auto", "npm", "pnpm", "yarn", "bun"],
  "install.overwritePolicy": ["prompt", "skip", "overwrite"],
  "registry.preferManifestTarget": ["true", "false"],
} satisfies Record<string, string[]>;

export function settingChoices(key: string) {
  return Object.hasOwn(editableSettings, key)
    ? editableSettings[key as keyof typeof editableSettings]
    : undefined;
}
