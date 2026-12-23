# Session Token Spend Audit (`#13267`)

**Date:** 2026-12-23
**Command:** `node scripts/analyze-session-tokens.mjs --limit 30`
**Sample:** 30 most recent `mattbutlerengineering` Claude Code sessions in `~/.claude/projects` (≥50 KB top-level JSONL, including sibling `subagents/*.jsonl` transcripts; 7,784 deduplicated assistant turns).

## Baseline Breakdown

| Bucket                          |     Turns | Turn Share | Tokens (incl. cache) | Token Share |
| ------------------------------- | --------: | ---------: | -------------------: | ----------: |
| Code discovery                  |     2,441 |      31.4% |          230,550,507 |       23.5% |
| Edit → lint/test/typecheck loop |       894 |      11.5% |          121,805,901 |       12.4% |
| Other tool calls / prose        |     4,449 |      57.2% |          630,352,499 |       64.1% |
| **Total**                       | **7,784** |   **100%** |      **982,708,907** |    **100%** |

- **Non-cache tokens (input + output):** `3,584,601`
- **Pre-push checks (`git push` / `pre-push-typecheck.sh`):** `10/108` failed (`9.3%`)
- **Top tools:** `Bash` (6,558), `Read` (723), `Edit` (606), `Agent` (237), `Write` (224), `SubagentHandback` (152) — heavy code discovery runs through `Bash` (`rg`/`grep`/`sed`/`git show`) inside subagents.

## Decision Threshold & Verdict

- **Threshold:** Proceed to `#13269` (`typescript-lsp` A/B trial) if discovery share `> 25%` (turns or tokens) **or** pre-push failure rate `> 15%`; otherwise close `#13269` / `#13270`.
- **Verdict:** **`PROCEED_TS_LSP_TRIAL`** — code discovery accounts for **31.4% of turns** (above the 25% threshold), while pre-push failure rate (`9.3%`) is below 15% and edit/validate retries are `11.5%` of turns (`12.4%` of tokens).

## Weekly Eval Checkpoint (`#11776`)

- `#11776` closed on **2026-12-19** (`ci-fix: weekly eval checkpoint did not run under claude-cli`).
- Latest baseline on `metrics-data` (`.metrics-data/eval-reports.jsonl`): **2026-11-28** (`passRate: 0.8`, `nonRunCount: 0`).
- `mbe-weekly-improve` runs on Fridays (`routine-liveness.jsonl` reports `alive`, 2026-12-22 artifact age `96.1h`); the 2026-12-18 run occurred before the fix merged.
- **Follow-up:** Confirm a fresh `eval-reports.jsonl` baseline appears on `metrics-data` after the first post-fix Friday run (**2026-12-25**).
