export type PlanFlags = {
  json?: boolean;
  dryRun?: boolean;
  diff?: boolean;
  check?: boolean;
  typecheck?: boolean | string;
};

export type RegistryFlags = {
  cwd: string;
  cache?: boolean;
  offline?: boolean;
  json?: boolean;
};

export type AddFlags = PlanFlags &
  RegistryFlags & {
    yes?: boolean;
    overwrite?: boolean;
    saveBase?: boolean;
    autoBase?: boolean;
    portable?: boolean;
    all?: boolean;
    components?: string[];
  };

export type AddIntent = {
  source: string;
  flags: AddFlags;
};

export type TrackIntent = {
  source: string;
  flags: RegistryFlags &
    Pick<AddFlags, "dryRun" | "yes" | "components" | "diff" | "portable"> & {
      from?: string;
      bases?: boolean;
    };
};

export type UpdateIntent = {
  flags: AddFlags & {
    registry?: string;
    exclude?: string[];
    guidedUpdate?: boolean;
    merge?: boolean;
    explain?: boolean;
    expectPlan?: string;
    candidate?: string;
  };
};

export type RemoveIntent = {
  flags: {
    cwd: string;
    components: string[];
    registry?: string;
    yes?: boolean;
    dryRun?: boolean;
    json?: boolean;
  };
};

export type InitIntent = {
  flags: { cwd: string; yes?: boolean; force?: boolean };
};

export type ListIntent = {
  source?: string;
  flags: RegistryFlags;
};

type BuildFlags = { format?: "shadcn"; registry?: string; components?: readonly string[] };
export type ValidateIntent = {
  source: string;
  flags: RegistryFlags & BuildFlags;
};

export type CacheIntent = {
  operation: "list" | "clean";
  flags: { cwd: string; json?: boolean; yes?: boolean; httpOnly?: boolean };
};

export type PackIntent = {
  source: string;
  output: string;
  flags: { cwd: string; force?: boolean } & BuildFlags;
};

export type SettingsIntent = {
  command: "config" | "registry";
  flags: { cwd: string; yes?: boolean; dryRun?: boolean };
} & (
  | { operation: "show" | "list" }
  | { operation: "get"; key: string }
  | { operation: "unset" | "remove"; key: string }
  | { operation: "add" | "set"; key: string; value: string }
);

export type PluginTemplate = "source" | "transform" | "resource";
export type CreateIntent = {
  command: "create";
  kind?: "registry" | "plugin";
  name?: string;
  plugin?: PluginTemplate;
  flags: { cwd: string; yes?: boolean; dryRun?: boolean; guided: boolean };
};

export type ReviewIntent = {
  command: "review";
  roster: string;
  flags: {
    cwd: string;
    candidate: string;
    offline?: boolean;
    check?: boolean;
    format: "json" | "markdown";
    maxRows?: number;
  };
};

export type CompletionShell = "bash" | "zsh";

export type CommandIntent =
  | { command: "completion"; shell: CompletionShell; flags: { cwd: string } }
  | ReviewIntent
  | CreateIntent
  | SettingsIntent
  | {
      command: "conflicts";
      request:
        | { kind: "add"; registry: string; components: string[] }
        | {
            kind: "update";
            registry?: string;
            components?: string[];
            exclude?: string[];
            merge?: boolean;
          };
      flags: RegistryFlags & { check?: boolean };
    }
  | { command: "status" | "doctor"; flags: { cwd: string; json?: boolean; bases?: boolean } }
  | ({ command: "cache" } & CacheIntent)
  | ({ command: "add" } & AddIntent)
  | ({ command: "track" } & TrackIntent)
  | ({ command: "init" } & InitIntent)
  | ({ command: "list" } & ListIntent)
  | ({ command: "validate" } & ValidateIntent)
  | ({ command: "pack" } & PackIntent)
  | ({ command: "remove" } & RemoveIntent)
  | ({ command: "update" } & UpdateIntent);
