---
name: chaos-agent
description: "Seed a non-breaking, pre-merge-detectable lint bug via scripts/chaos-agent.mjs to verify autonomous audit/CI loops catch and file issues. Invoke with /chaos-agent [--dry-run]."
user-invocable: true
disable-model-invocation: true
argument-hint: "[--dry-run]"
---

# Chaos Agent

Verifies the continuous improvement loop by seeding a pre-merge-detectable synthetic bug (`lint-violation`) and confirming that CI lint and audit loops catch it. All seeding logic lives in `scripts/chaos-agent.mjs` (backed by `@mbe/agent-core`'s `BUG_CATALOG`) and branch cleanup lives in `scripts/cleanup-chaos-branches.sh`.

## Pre-Flight Checks

Refuse to run inside a worktree (`.claude/worktrees/`) or off `main`:

```bash
case "$PWD" in
  */.claude/worktrees/*) echo "ERROR: run from main checkout, not a worktree"; exit 1 ;;
esac
[ "$(git branch --show-current)" = "main" ] || { echo "ERROR: must start from main"; exit 1; }
```

## Workflow

1. **Seed a pre-merge-detectable bug** (`lint-violation` only — live-site types never run on unmerged draft PRs, #7302):

```bash
node scripts/chaos-agent.mjs --type lint-violation            # or add --dry-run
```

2. **Verify detection:** the chaos PR is a draft so that nobody can merge it, and CI skips drafts. Start CI on its branch, then confirm CI's `static-checks` lint step fails on the chaos PR and that `/ci-monitor` or the audit workflow surfaces it:

```bash
gh workflow run ci.yml --ref <chaos branch>
```

3. **Close and clean up (48h hard deadline):** close the unmerged chaos PR, close any synthetic audit issue with a verification comment, and remove all stale chaos branches (local and remote):

```bash
./scripts/cleanup-chaos-branches.sh
```

4. **Record result:** append a JSONL entry (`timestamp`, `bug_type`, `verified`, `issue_number`, `note`) to `.claude/state/chaos-runs.jsonl` (record `verified: false` if a run timed out or went undetected).

## Scheduling

Scheduled runs execute in `.github/workflows/chaos-agent.yml` (not a claude.ai RemoteTrigger). Invoke manually via `/chaos-agent`.
