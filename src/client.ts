import { projectOptions } from "./projectOptions.js";
import type { ConflictReview, Project, ProjectPlan, ProjectRequest } from "./sdk/project.js";
import type { RegpickFailure, RegpickClient, RegpickOptions } from "./sdk/client.js";
import type { ReadCommand } from "./query.js";

// Query options contain primitives and two possible arrays of names. Preserve
// unknown properties for validation, even when the caller reuses the object.
function captureInput(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const options: Record<string, unknown> = { ...input };
  for (const key of ["components", "exclude"]) {
    const names = options[key];
    if (Array.isArray(names)) options[key] = [...names];
  }
  return options;
}

/** Create an isolated project reader. Loading a config never starts the CLI. */
export function createRegpick(options: RegpickOptions = {}): RegpickClient {
  const project = projectOptions(options);
  const read = async <C extends ReadCommand>(command: C, input?: unknown) => {
    const request = captureInput(input);
    const { runQuery } = await import("./query.js");
    return runQuery(project, command, request);
  };
  return {
    list: (registry) => read("list", registry),
    validate: (registry, options = {}) =>
      read("validate", { registry, options: captureInput(options) }),
    status: () => read("status"),
    doctor: (options = {}) => read("doctor", options),
    plan: (input) => read("add", input),
    planTracking: (input) => read("track", input),
    planUpdate: async (input = {}) => {
      const request = captureInput(input);
      return (await import("./projectApi.js")).readUpdatePreview(project, request);
    },
    planRemoval: (input) => read("remove", input),
  };
}

/** The project API has no writer. Snapshot caller-owned inputs before lazy loading. */
export function openProject(options: RegpickOptions = {}): Project {
  const context = projectOptions(options);
  const { status, doctor, list, validate } = createRegpick(context);
  function read<K extends "add" | "update">(
    method: "readConflicts",
    input: unknown,
  ): Promise<ConflictReview<K> | RegpickFailure>;
  function read<K extends ProjectRequest["kind"]>(
    method: "readPlan",
    input: unknown,
  ): Promise<ProjectPlan<K>>;
  async function read(method: "readPlan" | "readConflicts", input: unknown) {
    let snapshot;
    try {
      snapshot = structuredClone(input);
    } catch {
      return {
        schemaVersion: 1,
        status: "error",
        error: { code: "ValidationError", message: "Project inputs must contain only data." },
      } as const;
    }
    // Each reader validates the request and preserves its operation kind.
    return (await import("./projectApi.js"))[method](context, snapshot);
  }
  return {
    status,
    doctor,
    list,
    validate,
    reviewConflicts: (request) => read<typeof request.kind>("readConflicts", request),
    plan: (request, display = {}) => read<typeof request.kind>("readPlan", { request, display }),
    resolve: (draft, answers, display = {}) =>
      read<typeof draft.replay.request.kind>("readPlan", { draft, answers, display }),
    previewCandidate: async (input) => {
      const request = captureInput(input);
      return (await import("./projectApi.js")).readUpdatePreview(context, request, true);
    },
  };
}
