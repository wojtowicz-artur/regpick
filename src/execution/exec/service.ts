import { projectMutation } from "@/execution/mutation.js";
import { Effect } from "effect";
import { InstallError } from "@/core/errors.js";
import { ExecPort } from "./port.js";

export const ExecService = ExecPort.of({
  installPackages: (cwd, commands) =>
    Effect.forEach(
      commands,
      ({ command, args }) =>
        projectMutation({
          try: async (signal) => {
            const { execa } = await import("execa");
            signal.throwIfAborted();
            await execa(command, args, {
              cwd,
              stdio: "inherit",
              shell: false,
              cancelSignal: signal,
            });
          },
          catch: (cause) => new InstallError({ message: `Failed to execute ${command}`, cause }),
        }),
      { discard: true, concurrency: 1 },
    ),
});
