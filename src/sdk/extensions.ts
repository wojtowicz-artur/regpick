type Extension<Version extends 1 | 2> = {
  readonly apiVersion: Version;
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
export type SourcePlugin = Extension<1> & {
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
export type FileTransform = Extension<1> & {
  readonly type: "file-transform";
  transform(input: TransformInput): string | null | Promise<string | null>;
};

export type ResourceInput = {
  readonly component: string;
  readonly value: string | number | boolean | null;
};

export type ResourceClaim =
  | {
      readonly kind: "json-property";
      readonly path: string;
      readonly pointer: string;
      readonly value: ResourceInput["value"];
    }
  | {
      readonly kind: "css-variable";
      readonly path: string;
      readonly selector: ":root" | ".dark" | "@theme";
      readonly name: string;
      readonly value: string;
    };

/** Experimental. Resolve a namespaced kind to one or more declarations, without I/O. */
export type ResourceDefinition = Extension<2> & {
  readonly type: "resource";
  resolve(input: ResourceInput): readonly ResourceClaim[] | Promise<readonly ResourceClaim[]>;
};

export type SourceFixture = {
  readonly locator: string;
  /** Exact responses for getText. No requests are sent by the host. */
  readonly responses?: Readonly<Record<string, string>>;
};

/** One declaration in a testResources suite. */
export type ResourceTestCase = {
  readonly plugin: ResourceDefinition;
  readonly input: ResourceInput;
};
