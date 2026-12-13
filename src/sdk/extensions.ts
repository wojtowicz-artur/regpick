type Extension = {
  readonly apiVersion: 1;
  readonly name: string;
  /** Change this whenever the implementation changes. Included in plan approval. */
  readonly version: string;
};

export type SourceContext = {
  readonly signal: AbortSignal;
  readonly offline: boolean;
  readonly getText: (url: string) => Promise<string>;
};

/** Supplies a UTF-8 native manifest with inline files. The host parses and validates it. */
export type SourcePlugin = Extension & {
  readonly type: "source";
  readonly scheme: string;
  load(locator: string, context: SourceContext): Promise<string | Uint8Array>;
};

export type TransformInput = {
  readonly component: string;
  readonly path: string;
  readonly content: string;
};

/** Deterministic, in configuration order, before computing the upstream file hash. */
export type FileTransform = Extension & {
  readonly type: "file-transform";
  transform(input: TransformInput): string | null | Promise<string | null>;
};
