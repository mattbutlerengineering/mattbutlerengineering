# Agent Evals

Three evaluation suites cover the hospitality assistant and MCP surface (`#11914`, `#11892`, `#12947`):

| Suite             | Command (CI / offline)                      | Live Command                                      | Purpose                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------- | ------------------------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `evals/chat`      | `pnpm --dir services/agent eval:chat:check` | `pnpm --dir services/agent eval:chat --live`      | 44 synthetic cases covering tool selection, multi-turn follow-ups, write-confirmation stops, autonomy tiers, Host Stand focus, Guest Bot isolation, prompt-injection defense, and retrieval grounding. Enforces pass rate, step count, opt-in token/latency budgets (`--max-avg-tokens`, `--max-p95-latency-ms`), and **100% pass on security/confirmation cases**.                                                   |
| `evals/retrieval` | `pnpm --dir services/agent eval:retrieval`  | `pnpm --dir services/agent eval:retrieval --live` | 36 synthetic venue FAQ/menu/allergen/guest-note cases scored on Recall@5 and MRR against `venue-knowledge.ts` (Postgres `tsvector` + `ILIKE` in `--live` mode with temp venue seeding and cleanup, lexical + trigram overlap in offline fixture mode). Reports cross-venue/`staff_only` isolation and the vocabulary-mismatch miss list for the ADR-052 `pgvector` HNSW + RRF bar (>50 KB corpus or semantic misses). |
| `evals/mcp`       | `pnpm --dir services/agent test evals/mcp`  | `pnpm --dir services/agent eval:mcp [--holdout]`  | MCP tool-selection, argument, adversarial, and confirmation-stop evals (ADR-052 E3). Defaults to the active `GEN_PROVIDER` model from `src/lib/gen-config.ts` and exits non-zero when selection, pass rate, or 100% confirmation gate fails.                                                                                                                                                                          |

## Single Owner Command to Record Baselines (`#11914` & `#11892`)

Run one command with `ANTHROPIC_API_KEY` (or `GEMINI_API_KEY` with `GEN_PROVIDER=google`) in `services/agent/.env` to update `evals/chat/baseline.json` and emit fresh `evals/mcp` baselines (main + holdout) in one session:

```bash
pnpm --dir services/agent eval:record-baselines
```

That runs:

1. `evals/chat/run.ts --live --record-baseline --write-baseline` — updates `services/agent/evals/chat/baseline.json` (`#11914`).
2. `evals/mcp/run.ts --record-baseline` — prints the main MCP suite baseline JSON for ADR-052 E3 (`#11892`).
3. `evals/mcp/run.ts --holdout --record-baseline` — prints the holdout MCP suite baseline JSON (`#11892`).

Commit the updated `services/agent/evals/chat/baseline.json` and paste the printed MCP baseline summary into ADR-052 rule E3.
