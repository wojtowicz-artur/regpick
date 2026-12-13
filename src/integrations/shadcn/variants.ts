import { computeHash } from "@/core/hash.js";
import type { FileInput } from "@/registry/port.js";
import { shadcnVariants, type ShadcnTransform } from "@/domain/namespaces.js";

// A recorded import choice precedes alias rewriting. Only an exact Git
// blob can establish a different directive for a newly tracked file.
export function materializeVariant({
  sourceFile: file,
  content: text,
  previous,
  before,
  allowVariants,
  rewrite,
}: FileInput) {
  const variants = file[shadcnVariants];
  let shadcnTransform: ShadcnTransform | undefined = previous
    ? previous.shadcnTransform
    : variants?.builtIn
      ? { cn: "declared" }
      : undefined;
  let content = rewrite(
    variants?.legacy !== undefined && !shadcnTransform?.cn ? variants.legacy : text,
  );
  let needsInstallationCommit = false;
  if (variants?.directive) {
    const retained = variants.directive + content;
    if (shadcnTransform?.useClient === "keep") content = retained;
    else if (!previous && allowVariants && before.hash !== null) {
      const hash = computeHash(retained);
      if (before.installationHash === hash) {
        content = retained;
        shadcnTransform = { ...shadcnTransform, useClient: "keep" };
      } else if (before.installationHash === undefined && before.hash === hash)
        needsInstallationCommit = true;
    }
  }
  return {
    content,
    before,
    ...(variants?.resolveAlias && { resolveAlias: variants.resolveAlias }),
    ...(shadcnTransform && { shadcnTransform }),
    ...(needsInstallationCommit && { needsInstallationCommit: true }),
  };
}
