import { Schema as S } from "effect";
import type { SharedRevision } from "./external.js";

const digest = S.String.check(S.isPattern(/^[a-f0-9]{64}$/));
const name = S.NonEmptyString.check(S.isTrimmed());
const approval = S.Struct({
  candidateId: digest,
  projects: S.Array(
    S.Struct({
      project: name,
      profile: S.optionalKey(name),
      entries: S.Array(S.Struct({ id: digest, revision: digest })),
    }),
  ),
});

export type RevisionApproval = {
  readonly candidateId: string;
  readonly projects: readonly {
    readonly project: string;
    readonly profile?: string;
    readonly entries: readonly { readonly id: string; readonly revision: string }[];
  }[];
};
export type RevisionFinding =
  | { code: "missing_approval" | "wrong_profile" | "not_checked" }
  | { code: "changed" | "missing" | "unexpected" | "retained"; id: string };

// The roster and baseline come from the trusted collector. Never take policy,
// profile membership or expected hashes from a consumer's summary.
export function approvedRevisions(value: RevisionApproval) {
  if (!S.is(approval)(value)) throw new Error("Invalid revision approval.");
  const projects = new Map<string, { profile?: string; entries: Map<string, string> }>();
  for (const { project, profile, entries } of value.projects) {
    if (projects.has(project)) throw new Error("Duplicate project in revision approval.");
    const expected = new Map(entries.map(({ id, revision }) => [id, revision]));
    if (expected.size !== entries.length) throw new Error("Duplicate item in revision approval.");
    projects.set(project, { profile, entries: expected });
  }
  return (
    project: string,
    profile: string | undefined,
    entries: readonly SharedRevision[] | undefined,
  ): RevisionFinding[] => {
    const expected = projects.get(project);
    if (!expected) return [{ code: "missing_approval" }];
    if (profile !== expected.profile) return [{ code: "wrong_profile" }];
    if (!entries) return [{ code: "not_checked" }];
    const actual = new Map(entries.map(({ id, revision }) => [id, revision]));
    const findings: RevisionFinding[] = [];
    const ids = new Set([...expected.entries.keys(), ...actual.keys()]);
    for (const id of [...ids].sort()) {
      const revision = actual.get(id);
      if (revision === undefined) findings.push({ code: "missing", id });
      else if (revision === null) findings.push({ code: "retained", id });
      else if (!expected.entries.has(id)) findings.push({ code: "unexpected", id });
      else if (revision !== expected.entries.get(id)) findings.push({ code: "changed", id });
    }
    return findings;
  };
}
