# Session Token Spend Audit (Baseline)

- **Issue:** `#13267`
- **Audit date:** `2026-12-23`
- **Transcript source:** Local Claude Code JSONL transcripts (`~/.claude/projects/-Users-mbutler-github-mattbutlerengineering`, including `*/subagents/*.jsonl`)
- **Sample:** 50 most recent qualifying sessions (57 scanned, 7 skipped with `< 3` assistant turns; `14` main + `36` subagent; `1,531` discovered files total)
- **Script:** [`scripts/analyze-session-tokens.mjs`](../../scripts/analyze-session-tokens.mjs)

## How to re-run

```bash
node scripts/analyze-session-tokens.mjs --limit 50 --markdown
node scripts/analyze-session-tokens.mjs --limit 50 --json
node scripts/analyze-session-tokens.mjs --limit 50 --no-subagents --markdown
```

The script deduplicates streaming assistant chunks that share the same `message.id` (keeping max/final `usage` counts and merging `content` blocks), ignores `<synthetic>` assistant entries, and skips short aborted sessions (`--min-turns 3`).

## Baseline results (50 qualifying sessions)

- **Total turns:** 1,855 | **Tool calls:** 1,891
- **All tokens:** 179,568,693 (`4,394` input + `710,910` output + `4,186,823` cache creation + `174,666,566` cache read)
- **Non-cached tokens:** 4,902,127 (`2.7%` of all tokens)
- **Typecheck calls:** 57 | **Typecheck failures:** 4 across 4 sessions (`8%`)
- **Verify/retry loops:** 28 (`21` main, `7` subagent)

### Combined breakdown

| Category       |    Tool calls |         Turns |         All tokens | Non-cached tokens |   Output tokens |
| -------------- | ------------: | ------------: | -----------------: | ----------------: | --------------: |
| `exploration`  |   419 (22.2%) |   277.6 (15%) | 21,370,295 (11.9%) | 1,065,901 (21.7%) |  92,861 (13.1%) |
| `verification` |      151 (8%) |  142.8 (7.7%) |  14,019,981 (7.8%) |    234,638 (4.8%) |   67,972 (9.6%) |
| `edit`         |   221 (11.7%) |   98.9 (5.3%) |  10,098,404 (5.6%) |    251,255 (5.1%) | 123,548 (17.4%) |
| `other`        | 1,100 (58.2%) | 957.7 (51.6%) | 87,493,859 (48.7%) | 3,006,649 (61.3%) | 342,885 (48.2%) |
| `text_only`    |        0 (0%) | 378.0 (20.4%) | 46,586,154 (25.9%) |      343,685 (7%) |  83,644 (11.8%) |

### Main sessions (14)

- **Typecheck calls:** 39 | **Typecheck failures:** 3 across 3 sessions (`21.4%`)
- **Verify/retry loops:** 21

| Category       |  Tool calls |         Turns |         All tokens | Non-cached tokens |   Output tokens |
| -------------- | ----------: | ------------: | -----------------: | ----------------: | --------------: |
| `exploration`  |  92 (11.3%) |   82.5 (7.3%) |   6,665,098 (5.5%) |   264,869 (11.3%) |   24,430 (6.3%) |
| `verification` |  85 (10.4%) |   82.0 (7.3%) |   8,108,076 (6.7%) |    139,480 (5.9%) |  39,798 (10.3%) |
| `edit`         |   45 (5.5%) |   26.9 (2.4%) |     2,430,879 (2%) |     66,029 (2.8%) |   33,721 (8.8%) |
| `other`        | 595 (72.8%) | 567.6 (50.2%) | 58,299,777 (47.9%) | 1,548,181 (65.8%) | 203,675 (52.9%) |
| `text_only`    |      0 (0%) | 372.0 (32.9%) |   46,286,994 (38%) |   334,255 (14.2%) |  83,096 (21.6%) |

### Subagent sessions (36)

- **Typecheck calls:** 18 | **Typecheck failures:** 1 across 1 session (`2.8%`)
- **Verify/retry loops:** 7

| Category       |  Tool calls |         Turns |         All tokens | Non-cached tokens |   Output tokens |
| -------------- | ----------: | ------------: | -----------------: | ----------------: | --------------: |
| `exploration`  | 327 (30.4%) | 195.1 (26.9%) | 14,705,198 (25.5%) |   801,031 (31.4%) |    68,432 (21%) |
| `verification` |   66 (6.1%) |   60.8 (8.4%) |  5,911,905 (10.2%) |     95,158 (3.7%) |   28,174 (8.6%) |
| `edit`         | 176 (16.4%) |   72.0 (9.9%) |  7,667,524 (13.3%) |    185,226 (7.3%) |  89,827 (27.5%) |
| `other`        |   505 (47%) | 390.0 (53.9%) | 29,194,083 (50.5%) | 1,458,468 (57.2%) | 139,210 (42.7%) |
| `text_only`    |      0 (0%) |    6.0 (0.8%) |     299,160 (0.5%) |      9,430 (0.4%) |      548 (0.2%) |

## Decision threshold evaluation (`#13269` / `#13270`)

Thresholds defined in `#13267`:

- **Exploration threshold:** `> 25%` of tokens
- **Typecheck failure threshold:** `>= 20%` of sessions hitting a typecheck failure

**Combined script verdict: `skip_lsp_trial`**

- Exploration is `11.9%` of all tokens (`21.7%` of non-cached tokens) — below `> 25%`.
- Typecheck failures occurred in `8%` of sessions (`4 / 50`) — below `>= 20%`.

### Important nuance: main vs. subagent split

Although the combined sample fails both thresholds, the two session types behave very differently:

- **Subagent coding workers (36 sessions)** cross the exploration threshold: `25.5%` of all tokens, `31.4%` of non-cached tokens, and `30.4%` of tool calls go to `exploration`. Typecheck failures in subagents are rare (`2.8%`, `1 / 36`).
- **Main orchestration sessions (14 sessions)** spend almost no tokens on exploration (`5.5%` all / `11.3%` non-cached) and spend most tokens in `other` (`47.9%` all / `65.8%` non-cached — PR polling, `gh` CLI, git mutations, delegation) and `text_only` (`38%` all). They account for `3 / 4` typecheck-failing sessions (`21.4%`, mostly on `pre-push-typecheck`).

### Recommendation

1. **Keep `#13269` (`typescript-lsp` trial) deferred or narrowed:** On the combined baseline, neither threshold triggers. Only proceed with `#13269` if you want to target **subagent coding workers specifically** (where exploration is `31.4%` of non-cached tokens), and benchmark it strictly on cross-package subagent tasks.
2. **Keep `#13270` (`@ttsc/graph` backup trial) deferred.**
3. **Prioritize `#13266` (`tsgo` benchmark) over code graphs:** `other` orchestration/CLI calls (`61.3%` of non-cached tokens) dominate total spend, while `tsgo` offers a deterministic wall-clock speedup on `typecheck` (57 calls in 50 sessions) with zero prompt-context risk.

## `#11776` weekly eval checkpoint status

- **Fix merged:** PR `#12854` (`fix(agent-core): let claude-cli adapter run as root and close child stdin`) merged on `2026-12-19T20:12:38Z` and closed `#11776`.
- **Fresh baseline status as of `2026-12-23`:** **Not yet landed.** On the `metrics-data` branch, `eval-reports.jsonl` still has `28` rows with its newest timestamp at `2026-11-28T05:32:56.346Z` (`passRate: 0.8`, `meanScore: 0.95`, `meanCostUsd: 0.3902`, `meanTurns: 12`).
- **Next checkpoint:** The first scheduled post-fix Friday `mbe-weekly-improve` run is `2026-12-25`. Re-check `eval-reports.jsonl` on `metrics-data` after that run to confirm fresh baselines are flowing.
