import type { ConfigTag } from "./port.js";
export function configIdentity({ registry, install, resolve, plugins }: typeof ConfigTag.Service) {
  return {
    registry,
    install,
    resolve,
    plugins: plugins.map((plugin) => ({
      type: plugin.type,
      name: plugin.name,
      apiVersion: plugin.apiVersion,
      version: plugin.version,
      ...(plugin.type === "source" && { scheme: plugin.scheme }),
    })),
  };
}
