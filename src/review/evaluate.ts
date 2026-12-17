import { approvedRevisions, type RevisionApproval } from "./approval.js";
import { checked, compared, type Outcome, type Summary } from "./artifacts.js";
import { compareRevisions, type SharedRevision } from "./external.js";

export type ReviewProject = {
  readonly project: string;
  readonly owner: string;
  readonly profile?: string;
  readonly summary?: unknown;
};

export type ReleasePolicy = {
  /** Retained for existing callers. A successful release always requires doctor evidence. */
  readonly requireDoctor?: boolean;
  readonly requireExternalRevisions?: boolean;
  readonly approval?: RevisionApproval;
};

export type ReleaseReport = ReturnType<typeof evaluateRelease>;

/** Evaluate a trusted roster, including jobs with no report. Only allow-listed
 * fields from the untrusted summaries may enter this serializable result. */
export function evaluateRelease(
  roster: readonly ReviewProject[],
  expectedCandidate?: string,
  options: ReleasePolicy = {},
) {
  return evaluateSummaries(
    roster.map(({ project, owner, profile, summary }) => ({
      project,
      owner,
      profile,
      summary: checked(summary),
    })),
    expectedCandidate,
    options,
  );
}

// Internal entry point for collectors that have already validated their artifacts.
export function evaluateSummaries(
  input: readonly (ReviewProject & { readonly summary: Summary })[],
  expectedCandidate: string | undefined,
  options: ReleasePolicy,
) {
  if (
    expectedCandidate !== undefined &&
    (typeof expectedCandidate !== "string" || !/^[a-f0-9]{64}$/.test(expectedCandidate))
  )
    throw new Error("Invalid expected candidate SHA-256.");
  const checkApproval =
    options.approval === undefined ? undefined : approvedRevisions(options.approval);
  if (options.approval && expectedCandidate && options.approval.candidateId !== expectedCandidate)
    throw new Error("Revision approval belongs to another candidate.");
  const ids = new Set(
    input.flatMap(({ summary }) => (summary.candidateId ? [summary.candidateId] : [])),
  );
  const candidate =
    expectedCandidate ??
    options.approval?.candidateId ??
    (ids.size === 1 ? [...ids][0] : undefined);
  // The trusted target determines the minimum evidence even when every
  // exporter supplied an older version. An inferred candidate also needs v3.
  const requireExternal =
    candidate !== undefined ||
    ids.size > 0 ||
    !!options.requireExternalRevisions ||
    input.some((r) => r.summary.version === 3);
  const minimumVersion = requireExternal ? 3 : 2;

  const names = new Set<string>();
  const groups = new Map<string | undefined, (readonly SharedRevision[])[]>();
  const classified = input.map(({ project, owner, profile, summary }) => {
    if (!project.trim() || project.trim() !== project || names.has(project))
      throw new Error("Every expected project needs a unique name.");
    if (profile !== undefined && (!profile.trim() || profile.trim() !== profile))
      throw new Error("Expected a non-empty profile name.");
    names.add(project);
    let status = summary.outcome;
    if (compared(status)) {
      if ((candidate && candidate !== summary.candidateId) || (!candidate && ids.size > 1))
        status = "wrong_candidate";
      else if (summary.version < minimumVersion) status = "not_checked";
    }
    const entries =
      summary.version === 3 && compared(status) ? summary.externalDependencies : undefined;
    if (entries) {
      const group = groups.get(profile) ?? [];
      group.push(entries);
      groups.set(profile, group);
    }
    return { project, owner, profile, summary, status, entries };
  });
  if (options.approval?.projects.some(({ project }) => !names.has(project)))
    throw new Error("Revision approval names a project outside the expected roster.");
  const comparisons = new Map(
    [...groups].map(([key, entries]) => [key, compareRevisions(entries)]),
  );
  const external = { shared: 0, different: 0, retained: 0 };
  const differentIds = new Set<string>();
  for (const { counts, differentIds: ids } of comparisons.values()) {
    external.shared += counts.shared;
    external.different += counts.different;
    external.retained += counts.retained;
    for (const id of ids) differentIds.add(id);
  }

  const rows = classified.map(({ project, owner, profile, summary, status, entries }) => {
    const reviewed = !(
      ["not_checked", "wrong_candidate", "failed", "untracked"] as Outcome[]
    ).includes(status);
    const legacy =
      summary.version < minimumVersion && compared(summary.outcome) && status === "not_checked";
    const doctor = summary.version !== 1 ? summary.doctor : undefined;
    const health = doctor && {
      status: doctor.status,
      issues: doctor.issues,
      warnings: doctor.warnings,
    };
    const scope =
      summary.version !== 1 && reviewed && summary.scope
        ? { components: summary.scope.components, registries: summary.scope.registries }
        : undefined;
    const problems = entries && comparisons.get(profile)!.problems(entries);
    const approval = checkApproval?.(project, profile, entries);
    const ok =
      status === "current" && !problems?.length && !approval?.length && health?.status === "ok";
    const { components, writes, merges, conflicts, missingBases, detached, packages, warnings } =
      summary;
    return {
      project,
      owner,
      profile,
      status,
      reviewed,
      legacy,
      health,
      scope,
      ok,
      approval,
      external: entries && problems ? { count: entries.length, problems } : undefined,
      counts: { components, writes, merges, conflicts, missingBases, detached, packages, warnings },
    };
  });
  const passed = rows.filter((r) => r.ok).length;
  return {
    ok: rows.length > 0 && passed === rows.length,
    candidate,
    requireDoctor: true,
    rows,
    passed,
    total: rows.length,
    assessed: rows.filter((r) => r.reviewed).length,
    current: rows.filter((r) => r.status === "current").length,
    passedDoctor: rows.filter((r) => r.health?.status === "ok").length,
    ...(requireExternal && { external, differentExternalIds: [...differentIds].sort() }),
  };
}
