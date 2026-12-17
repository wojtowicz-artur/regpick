import type { AppError } from "@/core/errors.js";
import { terminalText } from "../terminal.js";

export function reportError(error: AppError) {
  const write = (message: string) => console.error(terminalText(message));
  if (error._tag === "UserCancelled") {
    write(error.message);
    return;
  }

  let msg = `[${error._tag || "Error"}] ${error.message}`;

  if (error.message.startsWith("Unknown components:"))
    msg += "\nRun regpick list <registry> to check names or regpick add to choose interactively.";
  if (error.message.includes("requires components.json"))
    msg +=
      "\nSet up shadcn first (npx shadcn@latest init). Regpick init only configures Regpick. Try regpick demo without shadcn.";
  if (error.message.startsWith("Specify a registry for list"))
    msg += "\nTry regpick list ./registry.json or run regpick demo for an offline example.";

  if (error.cause) {
    if (error.cause instanceof Error) {
      msg += `\n\nCause:\n${error.cause.stack || error.cause.message}`;
    } else if (typeof error.cause === "object") {
      try {
        msg += `\n\nCause:\n${JSON.stringify(error.cause, null, 2)}`;
      } catch {
        msg += `\n\nCause: ${String(error.cause)}`;
      }
    } else {
      msg += `\n\nCause: ${String(error.cause)}`;
    }
  }

  write(msg);
}
