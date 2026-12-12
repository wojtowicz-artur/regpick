// The package entry point has no CLI side effects when imported by a config file.
export { defineConfig, type RegpickConfig, type RegpickConfigInput } from "./domain/configModel.js";
export type { RegpickPlugin } from "./sdk/index.js";
