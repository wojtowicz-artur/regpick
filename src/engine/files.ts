import { ValidationError } from "@/core/errors.js";
import { plannedContent, type FileCandidate } from "@/domain/changeSet.js";
import type { Write } from "@/domain/models/plan.js";
import type { FileResource } from "@/domain/resources.js";

export type FileEvidence =
  | FileCandidate
  | { operation: "remove"; owner: string; localHash: string | null | undefined };

export type FileDecision =
  | { action: "write"; write: Write }
  | { action: "preserve" }
  | { action: "missing" | "keep_unknown" | "keep_modified" }
  | { action: "delete"; before: string };

// A null hash means the file is absent. Undefined means we have no proof
// of its contents, for example when a legacy record has no upstream hash.
export function fileStatus(expected: string | undefined, current: string | null | undefined) {
  if (current === null) return "missing";
  if (!expected || current === undefined) return "unknown";
  return current === expected ? "clean" : "modified";
}

export function decideFile(
  resource: FileResource,
  evidence: FileEvidence,
): FileDecision | ValidationError {
  const { owner } = evidence;
  const invalid = () =>
    new ValidationError({ message: "Invalid file ownership for " + resource.path + "." });
  if (evidence.operation === "remove") {
    // A detached path during an update never enters this branch. Only an
    // explicit removal of the last verified owner can request deletion.
    const [claim] = resource.previous;
    if (
      !resource.affected ||
      resource.next.length ||
      resource.previous.length !== 1 ||
      claim.owner !== owner
    )
      return invalid();
    const status = fileStatus(claim.file.hash, evidence.localHash);
    if (status === "missing") return { action: "missing" };
    if (status === "unknown" || !evidence.localHash) return { action: "keep_unknown" };
    if (status === "modified") return { action: "keep_modified" };
    return { action: "delete", before: evidence.localHash };
  }

  const { file } = evidence;
  if (file.action !== "create" && file.action !== "replace" && file.action !== "merge")
    return { action: "preserve" };
  const [claim] = resource.next;
  if (
    !resource.affected ||
    resource.path !== file.path ||
    resource.previous.some((prior) => prior.owner !== owner) ||
    resource.next.length !== 1 ||
    claim.owner !== owner ||
    claim.file.hash !== file.hash
  )
    return invalid();
  // A merge writes the reviewed bytes but retains the upstream comparison hash.
  return { action: "write", write: { id: file.id, content: plannedContent(file) } };
}
