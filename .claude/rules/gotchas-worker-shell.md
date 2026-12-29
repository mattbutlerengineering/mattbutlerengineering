---
paths:
  - ".claude/agents/**"
  - ".claude/skills/**"
  - ".claude/implement-queue.md"
  - "docs/routines/**"
  - "scripts/**"
---

# Gotchas — worker shell, `gh`, and zsh

Path-scoped sibling of [gotchas.md](./gotchas.md#shell-zsh). Found by the 14-day transcript harvest in #9312.

- **`gh api` has no `--output` and no `-o` (33 failures in 14 days).** For job logs use `gh run view <run-id> --job <job-id> --log` (add `--log-failed` for failing steps only), or redirect: `gh api repos/<owner>/<repo>/actions/jobs/<job-id>/logs > <abs-path>`.
- **zsh expands an unquoted leading `=` word as `=cmd`:** `echo == title ==` fails with `(eval):N: == not found` (29 failures). Quote every separator: `echo "== title =="`.
- **zsh aborts on an unmatched glob:** an unquoted `--filter=...[origin/main]` fails with `no matches found`. Always write `--filter='...[origin/main]'`.
- **`gh pr merge --delete-branch` run while the PR's branch is checked out in a worktree merges fine, then fails to delete the LOCAL branch** (`cannot delete branch ... used by worktree`, 11 failures). Do not retry the merge. Confirm with `gh pr view <N> --repo <owner/repo> --json state,mergedAt`, delete the remote ref if it survived (`gh api -X DELETE repos/<owner>/<repo>/git/refs/heads/<branch>`), and leave the local branch and worktree to `scripts/reap-worktrees.mjs`.
- **Worktree-isolated subagents' Bash has an isolation classifier** rejecting heredocs, compound commands and ambiguous `git`/`gh`/`sed` forms (27 rejections in one worker). Prescribe up front: Write/Edit for file content (scripts in scratchpad, run as one plain `python3 <path>`); one simple command per call, absolute paths; `gh` with `--repo`. Only under `isolation: "worktree"`.
- **Committed worker worktrees are never auto-removed**: `scripts/reap-worktrees.mjs` (implement-queue Phase 4) reaps them, refusing any with an open PR or live process; its `--force` is deliberate (#3950).
- **A fresh worktree has no `tools/cli/dist`**: `bootstrap-worktree.mjs` only builds workspace packages another package imports via `dist/`; nothing in-repo imports `@mbe/cli`'s dist, so it's skipped, and `node tools/cli/dist/index.js ...` fails `MODULE_NOT_FOUND` until you `pnpm build --filter @mbe/cli...` first (no check: judgment — a leaf CLI invocation in a skill's bash fence isn't a pattern an ESLint rule or dependency-cruiser rule can distinguish from one already preceded by a build step).
