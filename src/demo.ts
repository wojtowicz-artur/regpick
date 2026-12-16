import { Effect } from "effect";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runCommand } from "./bootstrap.js";
import { defaultsOnly } from "./configuration/loader.js";
import { parseCliArgs } from "./interfaces/cli/parser.js";

// Use the same CLI plans, approvals and writer as a real local project.
export const demo = (signal: AbortSignal) =>
  Effect.acquireUseRelease(
    Effect.sync(() => mkdtempSync(path.join(realpathSync(tmpdir()), "regpick-demo-"))),
    Effect.fnUntraced(function* (cwd: string) {
      const step = (args: string[]) => {
        console.log("\nregpick " + args.join(" "));
        const intent = parseCliArgs(["--cwd", cwd, ...args], false);
        if (!intent) throw new Error("Missing demo command");
        return runCommand(intent, signal).pipe(Effect.provideService(defaultsOnly, true));
      };
      const file = path.join(cwd, "src", "greeting.ts");
      const code = (name: string, mark: string) =>
        'export const name = "' +
        name +
        '";\n\n// Punctuation\nexport const mark = "' +
        mark +
        '";\n';
      const publish = (name: string, mark: string) =>
        writeFileSync(
          path.join(cwd, "registry.json"),
          JSON.stringify({
            name: "demo",
            items: [
              {
                name: "greeting",
                type: "registry:util",
                files: [{ path: "greeting.ts", content: code(name, mark) }],
              },
            ],
          }),
        );
      console.log("Offline demo in a temporary project. Only the demo approves its own writes.");
      publish("World", ".");
      yield* step(["add", "./registry.json", "greeting", "--portable", "--offline", "--yes"]);
      console.log("\nChange World to Ada locally. The registry changes punctuation.");
      writeFileSync(file, code("Ada", "."));
      publish("World", "!");
      yield* step(["preview", "update", "--merge", "--offline", "--diff"]);
      yield* step(["update", "--merge", "--offline", "--yes"]);
      if (readFileSync(file, "utf8") !== code("Ada", "!")) throw new Error("Demo merge failed");
      console.log("\nBoth changes survived. Now the registry also edits the name.");
      publish("Sam", "!");
      yield* step(["preview", "update", "--merge", "--offline", "--diff"]);
      console.log(
        "\nAfter reviewing the diff, manually replace Ada with Sam and sync the tracked original.",
      );
      writeFileSync(file, code("Sam", "!"));
      yield* step(["update", "--merge", "--offline", "--yes"]);
      console.log("Customize the name again before removing the component.");
      writeFileSync(file, code("Ada", "!"));
      yield* step(["remove", "greeting", "--yes"]);
      if (readFileSync(file, "utf8") !== code("Ada", "!")) throw new Error("Demo lost local edits");
      console.log("Removal stopped tracking and kept your edited file.");
    }),
    (cwd) => Effect.sync(() => rmSync(cwd, { recursive: true, force: true })),
  ).pipe(
    Effect.tap(() =>
      Effect.sync(() =>
        console.log("Demo cleaned up. Try regpick add in an interactive terminal."),
      ),
    ),
  );
