export type PlanFlags = {
  json?: boolean;
  dryRun?: boolean;
  diff?: boolean;
  check?: boolean;
};

export type AddFlags = PlanFlags & {
  cwd: string;
  yes?: boolean;
  overwrite?: boolean;
  all?: boolean;
  components?: string[];
};

export type AddIntent = {
  source: string;
  flags: AddFlags;
};

export type UpdateIntent = {
  flags: AddFlags & { registry?: string; exclude?: string[] };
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
  flags: { cwd: string; json?: boolean };
};

export type ValidateIntent = {
  source: string;
  flags: { cwd: string; json?: boolean };
};

export type PackIntent = {
  source: string;
  output: string;
  flags: { cwd: string; force?: boolean };
};

export type CommandIntent =
  | { command: "status" | "doctor"; flags: { cwd: string; json?: boolean } }
  | ({ command: "add" } & AddIntent)
  | ({ command: "init" } & InitIntent)
  | ({ command: "list" } & ListIntent)
  | ({ command: "validate" } & ValidateIntent)
  | ({ command: "pack" } & PackIntent)
  | ({ command: "remove" } & RemoveIntent)
  | ({ command: "update" } & UpdateIntent);
