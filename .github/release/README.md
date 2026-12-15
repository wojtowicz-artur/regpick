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
