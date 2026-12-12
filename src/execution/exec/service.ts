import { Effect } from "effect";
import { execa } from "execa";
import { InstallError } from "@/core/errors.js";
import { ExecPort } from "./port.js";

export const ExecService = ExecPort.of({
  installPackages: (cwd, commands) =>
    Effect.forEach(
      commands,
      ({ command, args }) =>
        Effect.tryPromise({
          try: (signal) =>
            execa(command, args, { cwd, stdio: "inherit", shell: false, cancelSignal: signal }),
          catch: (cause) => new InstallError({ message: `Failed to execute ${command}`, cause }),
        }),
      { discard: true, concurrency: 1 },
    ),
});
