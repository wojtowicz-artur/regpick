import type { Outcome, ProjectSummary } from "./artifacts.js";
import type { ReleaseReport } from "./evaluate.js";

const decisions: Record<Outcome, [string, string]> = {
  current: ["Current", "No update needed"],
  ready: ["Update available", "Review the plan"],
  merge: ["Merge available", "Check preserved edits"],
  conflict: ["File conflict", "Resolve local edits"],
  missing_base: ["Missing base", "Restore the verified original"],
  dependency_conflict: ["Package conflict", "Review package requirements"],
  untracked: ["Untracked", "Verify the installation with track"],
  failed: ["Check failed", "Inspect the project check"],
  not_checked: ["Not assessed", "Run the project check"],
  wrong_candidate: ["Different release", "Check the requested candidate"],
};

export function safeLabel(value: string) {
  // Code spans suppress mentions and linkification. Exclude pipes, code
  // delimiters, HTML, newlines and invisible direction controls.
  const text = value
    .replace(/[^\p{L}\p{M}\p{N} .@_/-]/gu, " ")
    .replace(/ +/g, " ")
    .trim()
    .slice(0, 90);
  return "`" + (text || "unknown") + "`";
}

function impact(summary: ReleaseReport["rows"][number]["counts"]) {
  function countOf(size: number, label: string) {
    return size ? size + " " + label + (size === 1 ? "" : "s") : "";
  }
  return (
    [
      countOf(summary.components, "component"),
      countOf(summary.writes, "write"),
      countOf(summary.merges, "merge"),
      countOf(summary.conflicts, "conflict"),
      countOf(summary.detached, "detached path"),
      countOf(summary.packages, "package"),
      countOf(summary.warnings, "warning"),
    ]
      .filter(Boolean)
      .join(", ") || "None"
  );
}

function doctorLabel(result: ProjectSummary["doctor"] | undefined) {
  if (!result) return "Not assessed";
  const { status, issues, warnings } = result;
  const label = {
    ok: "Passed",
    issues_found: issues + (issues === 1 ? " issue" : " issues"),
    untracked: "Untracked",
    failed: "Check failed",
    not_checked: "Not assessed",
  }[status];
  return label + (warnings ? ", " + warnings + (warnings === 1 ? " warning" : " warnings") : "");
}

export function renderMarkdown(report: ReleaseReport): string {
  const { rows, assessed, current, passedDoctor, passed, candidate, requireDoctor } = report;
  const comparison = report.external;
  // A collision in a shortened label must not make two different revisions
  // look identical in the table. The decision always uses the full digest.
  const prefixes = new Map<string, string | null>();
  function remember(digest: string) {
    const prefix = digest.slice(0, 12);
    const previous = prefixes.get(prefix);
    prefixes.set(prefix, previous === undefined || previous === digest ? digest : null);
  }
  function display(digest: string) {
    const prefix = digest.slice(0, 12);
    return prefixes.get(prefix) === digest ? prefix : digest;
  }
  for (const row of rows) {
    for (const { id, revision } of row.external?.problems ?? []) {
      remember(id);
      if (revision !== null) remember(revision);
    }
    for (const finding of row.approval ?? []) if ("id" in finding) remember(finding.id);
  }
  function externalLabel(data: ReleaseReport["rows"][number]["external"]) {
    if (!data) return { text: "Not assessed" };
    if (!data.count) return { text: "None" };
    const { problems } = data;
    const details = problems
      .slice(0, 3)
      .map(
        ({ id, revision }) =>
          "`" +
          display(id) +
          "` " +
          (revision === null ? "retained" : "at `" + display(revision) + "`"),
      );
    if (problems.length > details.length)
      details.push("+" + (problems.length - details.length) + " more");
    const excluded = problems.some((entry) => entry.revision === null);
    const mismatch = problems.some((entry) => entry.revision !== null);
    const action = excluded
      ? mismatch
        ? "Compare revisions and check retained items"
        : "Check retained items"
      : mismatch
        ? "Compare external revisions"
        : undefined;
    return { text: details.join(", ") || data.count + " checked", action };
  }
  const body: string[] = [];
  for (const {
    project,
    owner,
    profile,
    status,
    scope,
    legacy,
    reviewed,
    health,
    counts: metrics,
    external: data,
    approval,
  } of rows) {
    const external = comparison && externalLabel(data);
    const [label, action] = decisions[status];
    const upstream = scope
      ? label +
        " (" +
        scope.components +
        (scope.components === 1 ? " component, " : " components, ") +
        scope.registries +
        (scope.registries === 1 ? " registry)" : " registries)")
      : label;
    const counts = reviewed && status !== "dependency_conflict" ? impact(metrics) : "Unknown";
    const migration = comparison ? "Export a v3 candidate summary" : "Export a v2 project summary";
    const actions = [
      ...(status === "current" ? [] : [legacy ? migration : action]),
      ...(approval?.length
        ? [
            "Review approval (" +
              approval
                .map((f) => ("id" in f ? f.code + " `" + display(f.id) + "`" : f.code))
                .slice(0, 3)
                .join(", ") +
              ")",
          ]
        : []),
      ...(external?.action ? [external.action] : []),
      ...(requireDoctor && health?.status !== "ok" ? ["Run regpick doctor"] : []),
    ];
    const next = actions.join(" · ") || action;
    body.push(
      "| " +
        [
          safeLabel(project) + (profile ? " · " + safeLabel(profile) : ""),
          safeLabel(owner),
          upstream,
          ...(requireDoctor ? [doctorLabel(health)] : []),
          ...(external ? [external.text] : []),
          counts,
          next,
        ].join(" | ") +
        " |",
    );
  }
  return [
    "## Regpick update review",
    "",
    `**${assessed} of ${rows.length} assessed** · ${current} current upstream` +
      (requireDoctor ? ` · ${passedDoctor} passed doctor` : "") +
      ` · ${rows.length - passed} awaiting review`,
    ...(candidate ? ["", "Candidate `" + candidate + "`"] : []),
    "",
    ...(comparison
      ? [
          "External dependencies · " +
            comparison.shared +
            " shared · " +
            comparison.different +
            " with different revisions · " +
            comparison.retained +
            " retained",
          "",
          "| Project | Owner | Upstream | Doctor | External items | Proposed changes | Next step |",
          "| --- | --- | --- | --- | --- | --- | --- |",
        ]
      : requireDoctor
        ? [
            "| Project | Owner | Upstream | Doctor | Proposed changes | Next step |",
            "| --- | --- | --- | --- | --- | --- |",
          ]
        : [
            "| Project | Owner | Upstream | Proposed changes | Next step |",
            "| --- | --- | --- | --- | --- |",
          ]),
    ...body,
    "",
    ...(comparison && (comparison.different || comparison.retained)
      ? [
          "Match the item codes to the local `regpick update --candidate` output." +
            (comparison.retained ? " Retained items were excluded from the check." : ""),
          "",
        ]
      : []),
    requireDoctor
      ? "Doctor checks tracked files, portable bases and package declarations. Run build and runtime tests separately."
      : "This report checks upstream changes only. Run regpick doctor separately for local project issues.",
    "Counts describe proposed changes. A conflict blocks the whole update. Review source diffs in each project.",
    "",
  ].join("\n");
}
