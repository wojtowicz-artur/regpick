import { JOURNAL_NAME } from "@/domain/models/state.js";

// Preload this module only in a test child. Terminate after the real filesystem
// operation completes, with no production failure hooks or timing assumptions.
export const interruptAfter = (step: string) => `
  import fs from "node:fs/promises";
  import path from "node:path";
  import { syncBuiltinESMExports } from "node:module";
  const stop = ${JSON.stringify(step)};
  for (const method of ["rename", "link"]) {
    const publish = fs[method];
    fs[method] = async (from, to) => {
      await publish(from, to);
      const file = path.basename(to);
      const step = file === "${JOURNAL_NAME}"
        ? JSON.parse(await fs.readFile(to, "utf8")).lastCompletedStep
        : file;
      if (step === stop) process.exit(86);
    };
  }
  const unlink = fs.unlink;
  fs.unlink = async file => {
    await unlink(file);
    if (path.basename(file) === stop) process.exit(86);
  };
  syncBuiltinESMExports();
`;
