import { Effect } from "effect";
import path from "node:path";
import { decideInit } from "@/domain/initCore.js";
import type { InitIntent } from "@/domain/models/intent.js";
import { InitConfigPort } from "@/interfaces/config/port.js";
import { PromptPort } from "@/interfaces/prompt/port.js";

export const initWorkflow = ({ flags }: InitIntent) =>
  Effect.gen(function* () {
    const config = yield* InitConfigPort;
    const prompt = yield* PromptPort;
    const target = yield* config.prepare(flags.cwd);
    const fileName = path.basename(target.filePath);
    const decision = decideInit(target.exists, flags);
    const approved =
      decision === "write" ||
      (decision === "ask-overwrite" &&
        prompt.interactive &&
        (yield* prompt
          .confirm({
            message: `File ${fileName} already exists. Overwrite?`,
            initialValue: false,
          })
          .pipe(Effect.catch(() => Effect.succeed(false)))));

    if (!approved) return yield* prompt.info(`Skipped overwriting ${fileName}`);
    yield* target.write;
    yield* prompt.success(`Successfully initialized ${fileName}`);
  });
