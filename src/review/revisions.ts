// Feed only resolved revisions. A single occurrence is neither shared nor different.
export function revisionIndex() {
  const first = new Map<string, string>();
  const shared = new Set<string>();
  const different = new Set<string>();
  return {
    shared,
    different,
    add(id: string, revision: string) {
      const previous = first.get(id);
      if (previous === undefined) first.set(id, revision);
      else {
        shared.add(id);
        if (previous !== revision) different.add(id);
      }
    },
  };
}
