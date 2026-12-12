import path from "node:path";
import { ValidationError } from "@/core/errors.js";
import type { CliArgs, PackIntent } from "@/domain/models/intent.js";

export function buildPackIntent(args: CliArgs): PackIntent {
  const [, source, output] = args.positionals;
  if (!source) throw new ValidationError({ message: "Missing source directory for 'pack'." });

  return {
    source,
    output: output ?? path.join(source, "registry.json"),
    flags: {
      cwd: typeof args.flags.cwd === "string" ? args.flags.cwd : process.cwd(),
      force: args.flags.force === true,
    },
  };
}
