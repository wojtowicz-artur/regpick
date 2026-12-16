import { Layer } from "effect";
import { createNodeFileSystemLive } from "./fs/node.js";
import { LockfileReaderLive } from "./lockfile/reader.js";

// CLI and SDK share these stateless services. Configuration and registry
// layers depend on the operation, and only a locked session provides writers.
export const ProjectLive = Layer.merge(createNodeFileSystemLive(), LockfileReaderLive);
export type ProjectServices = Layer.Success<typeof ProjectLive>;
