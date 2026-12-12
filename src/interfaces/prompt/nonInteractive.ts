import { Effect } from "effect";
import { UserCancelled } from "@/core/errors.js";
import { PromptPort } from "./port.js";

// JSON and SDK queries must never read stdin or emit terminal messages.
// A new workflow that unexpectedly requires a choice must fail closed.
const deny = () => Effect.fail(new UserCancelled({ message: "An explicit choice is required." }));
const silent = () => Effect.void;
export const nonInteractive = PromptPort.of({
  interactive: false,
  selectItems: deny,
  resolveConflicts: deny,
  confirmInstall: deny,
  confirmDependencyInstall: deny,
  text: deny,
  confirm: deny,
  select: deny,
  multiselect: deny,
  intro: silent,
  outro: silent,
  info: silent,
  warn: silent,
  error: silent,
  success: silent,
  log: silent,
});
