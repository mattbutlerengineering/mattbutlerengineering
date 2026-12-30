# Paired Ablation: `tobi/qmd` vs `rg` + `trace.py` over `docs/` — December 2026

Paired ablation for `#13282`, following the `idea-to-prod` protocol (`docs/research/knowledge-base-ablation.md`): 10 pre-registered lookup tasks over `docs/` run `n = 3` replicates per task per arm (**60 total runs**, 30 pairs) comparing plain `rg` + `tools/factory/trace.py` against a disposable read-only `@tobilu/qmd@2.9.0` local BM25 + vector index.

**Verdict: `SKIP`.** Add **no** permanent dependency, lockfile entry, or `.mcp.json` configuration.

Decision rule from `#13282`: `ADOPT` only if `qmd` pass rate is **not lower** and median tokens are **at least 20% lower**; otherwise `SKIP`. Across `n = 3` replicates (30 pairs):

- **Pass rate:** `30/30` (100%) vs `30/30` (100%) — tied (`0 pp`)
- **Median total tokens (incl. cache, pooled `n = 30`):** `32,429` (`rg`) → `34,183` (`qmd`) (**`+5.4%` more tokens**, far from `-20%`)
- **Median paired per-run delta:** **`+11.3%` more tokens** (`qmd` won only **10/30** pairs on tokens)
- **Sum total tokens:** `949,834` → `1,186,505` (**`+24.9%` more tokens**)
- **Total API cost (USD):** `$0.8672` → `$1.1764` (**`+$0.3092` / `+35.7%` more expensive**; `qmd` won **12/30** pairs)
- **Total wall time:** `210.9 s` → `516.2 s` (**`+144.8%` slower**, `2.45×`; `qmd` won **6/30** pairs)

> The harness and its tests were removed in #15039 once the evaluation closed. See git history.

## Current State

| Item                          | Value                                                                                                                                                                                          |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repo HEAD commit              | `830324c7d` (`feat/13282-meta-agent-paired-ablation-of-tobi-q`)                                                                                                                                |
| `docs/**/*.md` total / active | **834** total files / **386** active files after `.ignore` (`#13279` excludes shipped `docs/features/` and `docs/fixes/` from `rg`)                                                            |
| Cross-service KB (`#13280`)   | 5 pages in `docs/kb/` (`changesets-workspace-only-rialto`, `dual-waitlist-slot-alert-cancellation`, `edge-routing-two-gates`, `postgres-rls-owner-and-force`, `stripe-deposit-webhook-quirks`) |
| Living spec pilot (`#13283`)  | `docs/spec/hospitality/availability.md` (1 page)                                                                                                                                               |
| Control arm tools             | `ripgrep 14.1.1` (`rg`) + `CI=1 python3 tools/factory/trace.py --root . <key>` + `Read`                                                                                                        |
| Treatment arm tool            | `@tobilu/qmd@2.9.0` installed disposably in `/tmp/qmd-ablation-13282/tool` (removed after run; zero repo dependencies added)                                                                   |
| Harness & unit tests          | `scripts/ablate-qmd.mjs` + `scripts/__tests__/ablate-qmd.test.mjs` (14/14 passing)                                                                                                             |

## Method

- **Pre-registered tasks:** 10 lookup questions over `docs/` (`TASKS` in `scripts/ablate-qmd.mjs`) were written and committed to the harness **before** running either arm. Every task is answerable strictly from `docs/` in both arms (no git-only history facts that `qmd` cannot see, and none copied verbatim in `CLAUDE.md`/`AGENTS.md`). Unit tests verify every `expectedDocs` path exists on disk.
- **Model & isolation:** `claude-sonnet-5-6` (`--model sonnet`, Claude Code `2.1.358`) invoked headless with `--safe-mode --strict-mcp-config --output-format stream-json --verbose --max-turns 12 --no-session-persistence --permission-mode bypassPermissions --tools "Read,Bash"`. Both arms received equally short, strict system prompts restricting tool access to their own lookup surface.
- **Parity:** CLI-vs-CLI (`rg` + `trace.py` vs `qmd` CLI) with zero MCP server schema overhead charged to either arm.
- **Token accounting:** Matches [`scripts/analyze-session-tokens.mjs`](../../scripts/analyze-session-tokens.mjs): `totalTokens = input_tokens + output_tokens + cache_creation_input_tokens + cache_read_input_tokens`; `nonCacheTokens = input_tokens + output_tokens`.
- **Replicates:** Following `docs/research/knowledge-base-ablation.md`, we ran **3 replicates per task per arm** (`n = 3`, 60 total runs, 30 pairs). Replicate 1 landed on a razor-thin `n = 1` artifact (`-20.1%` ratio of medians vs `+14.5%` sum tokens, `+24.5%` cost, `+129.3%` wall time); running Replicates 2 and 3 resolved the variance cleanly.
- **Grading:** Deterministic regex checks (`gradeAnswer`) verified every required fact and cited path for all 60 runs (**60/60** passed, zero API errors).
- **Decision rule:** `computeVerdict` returns `ADOPT` iff `qmdPassRate >= rgPassRate` and `medianTokenReductionPct >= 20%`, otherwise `SKIP`.

## Index Build & Operational Footprint (`@tobilu/qmd@2.9.0`)

Measured on `darwin-arm64`, Node `v22.22.3`, SQLite `3.53.3`:

| Metric                              | Measured Value                                                                                                                                                                               |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Disposable npm install              | **218 MB** (154 packages under `/tmp/qmd-ablation-13282/tool`)                                                                                                                               |
| Files indexed                       | **834 / 834** markdown files (`**/*.md`) — **`qmd` does not respect `.ignore`**, so archived shipped runs (`#13279`) were indexed too                                                        |
| BM25 index build (`collection add`) | **3.10 s** (SQLite FTS5; 6 files warned for invalid `qmd.metadata` frontmatter)                                                                                                              |
| Vector embeddings (`qmd embed`)     | **7,255 chunks** embedded in **529.3 s (~8 m 49 s)** across two passes (pass 1 hit `--timeout 5` at 4,016 chunks / 301.3 s; pass 2 embedded 3,239 chunks / 228.0 s)                          |
| SQLite index size (`index.sqlite`)  | **63.5 MB** (`64M` on disk)                                                                                                                                                                  |
| Local GGUF models cached            | **2.2 GB** total cache: `hf_ggml-org_embeddinggemma-300M-Q8_0.gguf` (318 MB), `hf_ggml-org_qwen3-reranker-0.6b-q8_0.gguf` (610 MB), `hf_tobil_qmd-query-expansion-1.7B-q4_k_m.gguf` (1.2 GB) |
| Smoke latency: `qmd search` (BM25)  | **0.29 s** (`"README"`, `-n 2`)                                                                                                                                                              |
| Smoke latency: `qmd query` (hybrid) | **48.07 s** (`"monorepo overview"`, `-n 2`: 23.8 s query expansion + 22.6 s reranking + 0.9 s embedding)                                                                                     |

## Frozen Lookup Tasks & Ground Truth

| ID                                     | Category                | Target Doc(s)                                                                      | Required Facts Checked                                                                                                                          |
| -------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `t01-availability-pipeline-phone`      | Living spec             | `docs/spec/hospitality/availability.md`                                            | 8 pipeline gates in exact order; 3 soft overrides (`party_size`, `after_last_seating`, `pacing`); phone skips `booking_window` and seating grid |
| `t02-waitlist-eligibility-and-skip`    | KB (conceptual)         | `docs/kb/dual-waitlist-slot-alert-cancellation.md`                                 | `no_table` and `pacing`; all-blocked code `blocked`; skipped actor `system:time-upgrade`                                                        |
| `t03-stripe-cancel-and-webhook-errors` | KB (technical)          | `docs/kb/stripe-deposit-webhook-quirks.md`                                         | 5 `refunded` cancel reasons; `503` secret unset / `500` missing `rawBody`; HTTP `200` no-op + `warn` log                                        |
| `t04-postgres-rls-escape-hatch`        | KB (paraphrase)         | `docs/kb/postgres-rls-owner-and-force.md`                                          | `app_cross_venue_venues`; `sql` can be inlined (`plpgsql` required); `permission denied to set parameter`                                       |
| `t05-migration-locking-hazards`        | ADR                     | `docs/adr/ADR-069-new-migrations-are-scanned-for-locking-hazards-in-repo-audit.md` | 5 locking hazards; `-- UNSAFE-OK:` & `unsafe-ok-without-reason`; `squawk` rejected as new binary dependency                                     |
| `t06-dynamic-og-image-verdict`         | Evaluation (paraphrase) | `docs/evaluations/2026-11-11-dynamic-invite-og-image.md`                           | CPU time (not bundle size); `10 ms` Workers Free limit; warm render `2-4 ms` Satori / `16 ms` resvg                                             |
| `t07-edge-analytics-counts`            | Runbook (paraphrase)    | `docs/runbooks/edge-usage.md`                                                      | `scripts/edge-usage.mjs`; `SUM(_sample_interval)` (sampling); `--days` `1–90`; dataset `edge_requests`                                          |
| `t08-time-upgrades-host-pause`         | Runbook (ops)           | `docs/runbooks/reservation-time-upgrades-pilot.md`                                 | `host_emergency_close = true`; HTTP `403`; `FOR UPDATE` / `FOR SHARE`                                                                           |
| `t09-pr-tier-size-and-keywords`        | Governance / reference  | `docs/change-tiers.md`, `docs/claude-reference/labels-merge-gates.md`              | `1000` lines; excludes `dependency-graph.md`, `docs/features/`, `docs/fixes/`; checklist lines stripped before scan                             |
| `t10-venue-availability-lifecycle`     | Pipeline run / trace    | `docs/features/venue-availability/{prd,release}.md`                                | `2026-10-25` & `2026-10-26`; `"not ready to ship as is"`, `6` major / `0` critical; `20261025000000_add_venue_availability`                     |

## Per-Task Results (`n = 3` per arm)

| Task                                   | Pass (`rg` → `qmd`) | Median Turns (`rg` → `qmd`) | Median Total Tokens incl. cache (`rg` → `qmd`, Δ) | Median Non-Cache (`rg` → `qmd`) | Mean Cost USD (`rg` → `qmd`) | Mean Time s (`rg` → `qmd`) |
| -------------------------------------- | :-----------------: | :-------------------------: | :-----------------------------------------------: | :-----------------------------: | :--------------------------: | :------------------------: |
| `t01-availability-pipeline-phone`      |      3/3 → 3/3      |            4 → 3            |           34,172 → 26,402 (**-22.7%**)            |            601 → 759            |      $0.0291 → $0.0278       |         7.4 → 9.5          |
| `t02-waitlist-eligibility-and-skip`    |      3/3 → 3/3      |            2 → 5            |           14,428 → 57,285 (**+297.0%**)           |            288 → 889            |      $0.0105 → $0.0599       |         4.0 → 38.4         |
| `t03-stripe-cancel-and-webhook-errors` |      3/3 → 3/3      |            3 → 3            |              24,940 → 23,002 (-7.8%)              |            606 → 600            |      $0.0222 → $0.0172       |         5.8 → 6.9          |
| `t04-postgres-rls-escape-hatch`        |      3/3 → 3/3      |            4 → 4            |           36,223 → 26,918 (**-25.7%**)            |            785 → 736            |      $0.0355 → $0.0279       |         7.2 → 15.7         |
| `t05-migration-locking-hazards`        |      3/3 → 3/3      |            3 → 4            |             26,001 → 33,694 (+29.6%)              |            731 → 743            |      $0.0277 → $0.0296       |         6.5 → 19.5         |
| `t06-dynamic-og-image-verdict`         |      3/3 → 3/3      |            3 → 3            |              24,664 → 26,881 (+9.0%)              |            715 → 723            |      $0.0249 → $0.0293       |         6.5 → 23.7         |
| `t07-edge-analytics-counts`            |      3/3 → 3/3      |            4 → 4            |              35,452 → 34,633 (-2.3%)              |            827 → 894            |      $0.0365 → $0.0364       |         7.2 → 20.5         |
| `t08-time-upgrades-host-pause`         |      3/3 → 3/3      |            3 → 3            |              24,172 → 23,577 (-2.5%)              |            501 → 464            |      $0.0208 → $0.0210       |         5.5 → 5.8          |
| `t09-pr-tier-size-and-keywords`        |      3/3 → 3/3      |            5 → 7            |           55,647 → 82,772 (**+48.7%**)            |          1,000 → 1,251          |      $0.0515 → $0.0702       |         8.6 → 23.8         |
| `t10-venue-availability-lifecycle`     |      3/3 → 3/3      |            4 → 4            |             37,103 → 45,760 (+23.3%)              |            720 → 670            |      $0.0302 → $0.0728       |         11.5 → 8.2         |

### Replicate Stability

| Replicate       | Pass (`rg` → `qmd`) | Median Total Tokens (`rg` → `qmd`, Δ) | Sum Total Tokens (`rg` → `qmd`, Δ) | Total Cost USD (`rg` → `qmd`, Δ) | Wall Time s (`rg` → `qmd`) | Single-Rep Verdict |
| --------------- | :-----------------: | :-----------------------------------: | :--------------------------------: | :------------------------------: | :------------------------: | :----------------: |
| Rep 1 (`n = 1`) |    10/10 → 10/10    |       33,592 → 26,846 (-20.1%)        |     303,319 → 347,308 (+14.5%)     |    $0.3234 → $0.4026 (+24.5%)    |        74.0 → 169.6        |     `ADOPT`\*      |
| Rep 2 (`n = 1`) |    10/10 → 10/10    |       30,640 → 34,321 (+12.0%)        |     334,642 → 461,694 (+38.0%)     |    $0.2844 → $0.4371 (+53.7%)    |        69.4 → 214.6        |       `SKIP`       |
| Rep 3 (`n = 1`) |    10/10 → 10/10    |       28,924 → 34,476 (+19.2%)        |     311,873 → 377,503 (+21.0%)     |    $0.2595 → $0.3368 (+29.8%)    |        67.5 → 132.0        |       `SKIP`       |

\*Rep 1 crossed `-20.0%` by `0.08 pp` (27 tokens on the median) due to discrete 3-turn vs 4-turn variance, while simultaneously losing on sum tokens (`+14.5%`), cost (`+24.5%`), wall time (`+129.3%`), median paired delta (`-5.7%` worse), and win counts (`4/10` tokens, `4/10` cost, `3/10` latency). Running Replicates 2 and 3 per `knowledge-base-ablation.md` eliminated that small-sample noise.

## Aggregate Summary & Verdict (`n = 3`, 30 pairs / 60 runs)

| Metric                                             | `rg` + `trace.py` |       `tobi/qmd` |                                              Delta |
| -------------------------------------------------- | ----------------: | ---------------: | -------------------------------------------------: |
| Pass rate                                          |  **30/30 (100%)** | **30/30 (100%)** |                                               0 pp |
| Median turns                                       |                 4 |                4 |                                                0.0 |
| Median total tokens (incl. cache, pooled `n = 30`) |        **32,429** |           34,183 |                                  **+5.4% (worse)** |
| Median total tokens (of 10 per-task medians)       |        **30,087** |           30,306 |                                  **+0.7% (worse)** |
| Median paired per-run token change                 |                 — |                — |                                 **+11.3% (worse)** |
| Sum total tokens (30 runs)                         |       **949,834** |        1,186,505 |                                 **+24.9% (worse)** |
| Median non-cache tokens (pooled)                   |           **717** |              749 |                                  **+4.4% (worse)** |
| Sum non-cache tokens (30 runs)                     |        **20,624** |           23,400 |                                 **+13.5% (worse)** |
| Total API cost (USD)                               |       **$0.8672** |          $1.1764 |                        **+$0.3092 (+35.7% worse)** |
| Total wall time (s)                                |       **210.9 s** |          516.2 s |               **+305.3 s (+144.8% slower, 2.45×)** |
| Pairwise win count (`qmd` < `rg`, out of 30)       |                 — |                — | Tokens **10/30**, Cost **12/30**, Latency **6/30** |
| **Verdict (`#13282` rule)**                        |                 — |                — |                                         **`SKIP`** |

## Reading & Limits

1. **Why `rg` wins here:** With `#13279` (`.ignore` hiding shipped runs down to 386 active docs), `#13280` (`docs/kb/` 5 cross-service pages), and `#13283` (`docs/spec/hospitality/availability.md`), `rg` hits exact symbols and headings in one shell call (e.g., `t02-waitlist-eligibility-and-skip`: `2` turns / `14,428` tokens / `4.0 s` with `rg` vs `5` turns / `57,285` tokens / `38.4 s` with `qmd`).
2. **Where `qmd` actually helped:** On paraphrase-heavy lookups where exact symbol guessing took `rg` an extra turn (`t01` `-22.7%`, `t04` `-25.7%`), `qmd` saved 1 turn or ~8–9k tokens—still at equal or slower wall time (`9.5 s` vs `7.4 s`, `15.7 s` vs `7.2 s`) because `qmd query` runs local query expansion and reranking.
3. **Why `qmd` hurts on multi-doc/exact-term lookups:** On `t02` (`+297.0%`) and `t09` (`+48.7%`), `qmd` returned multiple candidate chunks and older ADRs alongside the target doc, triggering extra `qmd get` and `qmd query` turns (`5–7` turns vs `2–5` turns) that bloated context and cost.
4. **Compliance audit note:** Across all 60 runs, 55/60 were strictly compliant (`0` `qmd` calls in the `rg` arm; `0` filesystem `rg`/`grep`/`trace.py` calls in the `qmd` arm). Five `qmd` runs piped stdout through `grep` (`qmd ls docs | grep ...` on `t10` rep 1/3, `t01` rep 3, `t09` rep 3; `qmd get ... | grep ...` on `t08` rep 2, `t09` rep 3) rather than searching disk—highlighting that agents instinctively reach for `grep` to filter `qmd`'s output anyway.
5. **CLI vs MCP daemon:** We tested `qmd` via CLI (matching `rg` + `trace.py` parity with zero MCP schema bloat). Running `qmd mcp --daemon` would reduce per-call model-load latency on `qmd query`, but would **add** upfront MCP tool-schema tokens on every turn and require managing a background daemon + 2.2 GB of GGUF models + periodic `qmd update`/`qmd embed` rebuilds.
6. **`.ignore` mismatch:** `qmd collection add docs` indexed all **834** files (ignoring the repository's `.ignore` rules for shipped runs), doubling the embedding corpus compared to `rg`'s **386** active files. Re-scoping with explicit ignore globs would shrink build time and noise slightly, but would not close the gap on cost (`+35.7%`), total tokens (`+24.9%`), or `qmd`'s 2.2 GB / 8.8 min maintenance footprint at this repo scale.
7. **Single model / task set:** One model (`claude-sonnet-5-6`) and 10 single-repo tasks (`n = 3` each). Revisit only if active (non-archived) docs grow substantially past ~1,000 files or future session-token audits show sustained `docs/` lookup misses.

## Cleanup & Dependency Guarantee

- Disposable `/tmp/qmd-ablation-13282/` install, index, models, and raw JSON outputs were removed after recording all measurements above.
- **No permanent dependency added:** `package.json`, `pnpm-lock.yaml`, and `.mcp.json` are untouched.
- To reproduce the frozen task suite or re-score future runs: `node scripts/ablate-qmd.mjs --tasks-only` or `--aggregate <rep1.json> <rep2.json> <rep3.json>`.
