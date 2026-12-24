---
summary: Rialto is versioned workspace-only: non-dev edges to private pkgs or mixed changeset files fail changeset version.
sources: scripts/check-changeset-tree.mjs, scripts/check-rialto-changeset.mjs, packages/rialto/package.json, .changeset/config.json
verified: 91c83623b12938e6813cf4aa3ee9b2850216a1c4
related:
---

# Changesets & Workspace-Only Rialto

- `@mattbutlerengineering/rialto` keeps its legacy scope (not `@mbe/rialto`) and is **versioned with changesets** even though it is no longer published to a registry (#9698).
- `.changeset/config.json` leaves `privatePackages` un-set (private packages are always skipped by `@changesets/should-skip-package`). Any `dependencies`, `peerDependencies`, or `optionalDependencies` edge from a non-skipped package onto a private or ignored workspace package makes `changeset version` throw `Invalid tree` (`alsoSkipDependentsOfSkipped`). Only `devDependencies` edges are exempt.
- One `.changeset/*.md` file naming both a skipped (private/`ignore`d) package and a non-skipped package makes `changeset version` throw `Mixed changesets that contain both ignored and not ignored packages are not allowed` — split into separate files.

## Guard quirks in CI

- `scripts/check-changeset-tree.mjs` re-implements both rules over `package.json` and `.changeset/*.md` directly. An earlier version shelled out to `changeset status`, which runs `git merge-base main HEAD` internally and fails on detached CI PR checkouts that only have `origin/main`.
- `scripts/check-rialto-changeset.mjs` fails closed with distinct `BLOCKED` exit codes (10 shallow, 11 missing `origin/main`, 12 unreadable diff). It passes `--no-renames` on the repo-wide diff to avoid refetching blobs from the promisor remote in blobless CI checkouts, while keeping rename detection on the pathspec-bounded `.changeset` diff.
