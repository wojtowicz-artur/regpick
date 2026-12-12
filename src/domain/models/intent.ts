export type PlanFlags = {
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
  flags: PlanFlags & { cwd: string; yes?: boolean; overwrite?: boolean; all?: boolean };
};

export type InitIntent = {
  flags: { cwd: string; yes?: boolean; force?: boolean };
};

export type ListIntent = {
  source?: string;
  flags: { cwd: string };
};

export type PackIntent = {
  source: string;
  output: string;
  flags: { cwd: string; force?: boolean };
};

export type CommandIntent =
  | { command: "status" | "doctor"; flags: { cwd: string } }
  | ({ command: "add" } & AddIntent)
  | ({ command: "init" } & InitIntent)
  | ({ command: "list" } & ListIntent)
  | ({ command: "pack" } & PackIntent)
  | ({ command: "update" } & UpdateIntent);

export type CommandContext = {
  cwd: string;
  command: CommandIntent["command"];
};
