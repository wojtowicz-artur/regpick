import type { InitIntent } from "./models/intent.js";

export function decideInit(exists: boolean, flags: InitIntent["flags"]) {
  if (!exists || flags.force) return "write";
  return flags.yes ? "keep" : "ask-overwrite";
}
