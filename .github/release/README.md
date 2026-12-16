# Regpick release archives

The package test retains its local tarball only after the clean consumer passes.
Release keeps it as an Actions artifact for 14 days. After the npm latest test
passes, the archive job compares this file with the exact version on npm
(metadata, SHA-512 and downloaded bytes). It attaches regpick-VERSION.tgz and
SHA256SUMS to the corresponding public GitHub release. Existing assets must
match. A retry can complete a partial upload.

For a failed upload, rerun only the failed jobs while the artifact is available.
Inspect any mismatch before retrying. Do not rerun publication to fix assets.

The independent read-only audit runs after attachment. To repeat it, run
**Audit Regpick release** on main with the exact version without a v prefix.
Locally use Node 24 and run `node .github/release/archive.mjs audit 0.72.0`
from the repository root for a release with assets. This checks both downloads
without installing dependencies or relying on the current latest tag.

## Sequential minor releases

Run once from the repository root with an authenticated gh CLI. This command
writes to GitHub. Each merge to main starts publication. For a stack of
consecutive PRs targeting consecutive 0.x.0 minors, pass the minor currently
being published, the next PR number, the full merge SHA awaiting publication
and one reviewed head SHA per remaining PR, in order.

```sh
node .github/release/queue.mjs 80 28 "$MERGE_27" "$HEAD_28" "$HEAD_29"
```

This example waits for 0.80.0, merges #28, verifies 0.81.0, merges #29 and
verifies 0.82.0. Omit all head arguments for read-only verification of the
last release. GitHub must have retargeted the next PR to main. The PR may
show the preceding merge as its base only when the live branch points to
the verified, tagged release directly on top of it. Review the head list
before running. Keep main exclusive to the sequence. GitHub's merge API
guards the head only, so the script checks main immediately before merging
and validates both parents afterwards.

Waits for publication are limited to 30 minutes per version. Any unexpected
history, validation error or failed request stops the process. Never set up
automatic restarts. On interruption, check the last PR's merged state and
both parents on GitHub before resuming with the last successful merge SHA.
A timeout or dropped connection does not establish that a merge failed.
