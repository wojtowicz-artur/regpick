import { FileSystemPort } from "@/execution/fs/port.js";
import { HttpPort } from "@/execution/http/port.js";
import type { AdapterContext } from "@/sdk/RegistryAdapter.js";
import { Effect } from "effect";

export const createAdapterContext = (
  http: typeof HttpPort.Service,
  fs: typeof FileSystemPort.Service,
  cwd: string,
): AdapterContext => {
  return {
    cwd,
    fs: {
      existsSync: (path) => fs.existsSync(path),
      readFile: (path, encoding) => Effect.runPromise(fs.readFile(path, encoding)),
      stat: (path) => Effect.runPromise(fs.stat(path)),
      readdir: (path) => Effect.runPromise(fs.readdir(path)),
    },
    http: {
      getJson: <T = unknown>(url: string, timeoutMs?: number) =>
        Effect.runPromise(http.getJson<T>(url, timeoutMs)),
      getText: (url: string, timeoutMs?: number) => Effect.runPromise(http.getText(url, timeoutMs)),
    },
  };
};
