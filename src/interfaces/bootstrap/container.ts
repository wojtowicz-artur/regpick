import { Effect, Layer } from "effect";
import { AppError } from "../../core/errors.js";

import { createNodeFileSystemLive } from "../fs/node.js";
import { FileSystemPort } from "../fs/port.js";
import { createFetchHttpLive } from "../http/fetch.js";
import { HttpPort } from "../http/port.js";
import { createClackPromptLive } from "../prompt/clack.js";
import { PromptPort } from "../prompt/port.js";

import { ExecPort } from "../../execution/exec/port.js";
import { ExecService } from "../../execution/exec/service.js";

import { LockfilePort } from "../../execution/lockfile/port.js";
import { LockfileService } from "../../execution/lockfile/service.js";

import { JournalPort } from "../../execution/journal/port.js";
import { JournalService } from "../../execution/journal/service.js";

import { FileWriter, createFileWriter } from "../../execution/fileWriter.js";
import { RegistryPort } from "../../registry/port.js";
import { createRegistryService } from "../../registry/service.js";
import {
  ShadcnRegistryAdapter,
  HttpRegistryAdapter,
  FileRegistryAdapter,
  DirectoryRegistryAdapter,
  createAdapterContext,
} from "../../registry/adapters/index.js";

import { CommandContextTag, ConfigTag } from "../../core/context.js";
import { DEFAULT_CONFIG, readConfig } from "../../shell/config/index.js";
import { loadPlugins } from "../../shell/plugins/loader.js";

const createLockfileServiceLive = () => Layer.succeed(LockfilePort, LockfileService);
const createJournalServiceLive = () => Layer.succeed(JournalPort, JournalService);

export const buildRootLayer = (options?: {
  signal?: AbortSignal;
  cwd?: string;
}): Layer.Layer<
  | FileSystemPort
  | HttpPort
  | RegistryPort
  | FileWriter
  | ExecPort
  | PromptPort
  | LockfilePort
  | JournalPort
  | ConfigTag,
  AppError,
  CommandContextTag
> => {
  // ── Infrastruktura bazowa ──────────────────────────────────────────────────
  const FileSystemLive = createNodeFileSystemLive();
  const HttpLive = createFetchHttpLive({ signal: options?.signal });
  const PromptLive = createClackPromptLive();

  const BaseLive = Layer.mergeAll(FileSystemLive, HttpLive, PromptLive);

  // ── Execution subsystem ───────────────────────────────────────────────────
  const writer = Layer.effect(FileWriter, Effect.map(FileSystemPort, createFileWriter)).pipe(
    Layer.provideMerge(BaseLive),
  );
  const LockfileLive = createLockfileServiceLive();
  const JournalLive = createJournalServiceLive();

  // ── Config ────────────────────────────────────────────────────────────────
  const ConfigLive = Layer.effect(
    ConfigTag,
    Effect.gen(function* () {
      const ctx = yield* CommandContextTag;
      // init must be able to replace a broken config without executing it or loading plugins.
      if (ctx.command === "init" || ctx.command === "pack")
        return { ...DEFAULT_CONFIG, plugins: [] };
      const { config } = yield* readConfig(ctx.cwd);
      const resolvedPlugins = yield* loadPlugins(config.plugins, ctx.cwd);
      return { ...config, plugins: resolvedPlugins };
    }),
  ).pipe(Layer.provideMerge(BaseLive));

  const ExecLive = Layer.succeed(ExecPort, ExecService);

  // ── Registry subsystem ────────────────────────────────────────────────────
  const RegistryLive = Layer.effect(
    RegistryPort,
    Effect.gen(function* () {
      const http = yield* HttpPort;
      const fs = yield* FileSystemPort;
      const ctx = yield* CommandContextTag;
      const config = yield* ConfigTag;
      const customAdapters = config.plugins.filter((plugin) => plugin.type === "registry-adapter");

      const adapterCtx = createAdapterContext(http, fs, ctx.cwd);

      return createRegistryService(
        [
          ...customAdapters,
          new ShadcnRegistryAdapter(),
          new HttpRegistryAdapter(),
          new FileRegistryAdapter(),
          new DirectoryRegistryAdapter(),
        ],
        adapterCtx,
      );
    }),
  ).pipe(Layer.provideMerge(Layer.mergeAll(BaseLive, ConfigLive)));

  return Layer.mergeAll(writer, LockfileLive, JournalLive, RegistryLive, ExecLive);
};

export const container = buildRootLayer();
