# Agent Service

Fastify + Prisma service for AI agent session management. Port **3003**.

**Sessions are not run here (#11757).** Agent runs happen locally and in Actions. `POST /v1/sessions`, `POST /v1/orchestrate` and `POST /v1/webhooks/remediation` answer 503 ("Agent sessions are not run by this service") and create no row; `POST /v1/webhooks/github` verifies the signature and acknowledges 200 without acting. Session read, list, cancel, delete and event routes still serve rows that already exist.

## Reference

Domain model (session, event and stored-spec entities), source layout, API routes, session lifecycle examples, `@mbe/agent-core` usage and error codes: [docs/reference.md](./docs/reference.md). Read it before changing routes, entities or error codes.

## Error Handling & Testing

All errors use RFC 7807 Problem Details (ADR-008); domain context goes in top-level extension members, never nested in a `details` bag. Shape, integration diagrams, and session/SSE testing examples: [docs/reference.md § Error Handling](./docs/reference.md#error-handling).

## MCP tool eval

`evals/mcp/` holds a labelled eval of whether a client model picks the right MCP tool, passes the right arguments and stops at the write confirmation step (ADR-052 E3). `cases.json` is for tuning; `cases.holdout.json` is never used to tune tool descriptions. `pnpm test` runs the pure scorer and a stub-model run of every case with no model calls. `pnpm eval:mcp [--holdout] [--model <id>]` runs the cases against a live model (needs `ANTHROPIC_API_KEY`, costs money, not in CI) and prints one JSON score per case plus a summary of passes, tool calls, tool errors and tokens.

## Chat golden-transcript eval

`evals/chat/` scores the chat's tool choices and answers against fixed, synthetic cases (#11914): `cases.json` (user message, context, expected tool calls with key arguments, answer properties such as mentions the date or no invented table), `score.ts`, `gate.ts` (default 90% pass rate, at most 5 points under `baseline.json`) and `recorded/synthetic-outputs.json` (recorded model outputs the tests score offline). `pnpm eval:chat:check` runs the offline tests; `pnpm eval:chat --live` runs the cases against the live model with the real system prompt and tool definitions (Owner-run: needs a key and costs money); `--recorded <file>` scores a recorded run. Every case must be `synthetic: true`: never commit chat text, guest or venue data from a real trace. `.github/workflows/chat-eval.yml` runs on the files in `evals/chat/trigger-paths.json` and requires a `chat-eval:` line in the PR body.

## Commands

```bash
pnpm dev              # Hot-reload dev server (port 3003)
pnpm start            # Run compiled server (node dist/index.js)
pnpm build            # Compile TypeScript
pnpm build:openapi    # Generate openapi.json from route schemas
pnpm test             # Run all tests
pnpm test:watch       # Watch mode
pnpm test:coverage    # Coverage report
pnpm test:contract    # Run contract tests only
pnpm lint             # ESLint
pnpm typecheck        # TypeScript type check
pnpm db:generate      # Generate Prisma client
pnpm db:push          # Push schema (dev only)
pnpm db:migrate       # Create + apply migrations
pnpm db:migrate:deploy # Apply migrations (production)
pnpm db:migrate:status # Show migration status
```

## Environment Variables

Required: `DATABASE_URL`, `ANTHROPIC_API_KEY`, `GITHUB_TOKEN`. Required in prod: `AUTH_AUTHORITY`, `AUTH_AUDIENCE`. Full table (including `/api/gen/*` ceilings, `FLOOR_PLAN_IMAGE_IMPORT_ENABLED`, `GEN_PROVIDER`, `GEMINI_API_KEY`, webhooks): [docs/reference.md § Environment Variables](./docs/reference.md#environment-variables).

## Dockerfile gotchas

- `pnpm --filter <pkg> build` does NOT cascade to workspace deps. When adding a new workspace dep that needs compiling, add its build step to the RUN chain in dep order, and COPY lines for its `src/`, `tsconfig*.json`, plus any build config (for rialto: `vite.config.lib.ts` + `scripts/`).
- `packages/api-client` uses conditional exports — `production` resolves to `dist/`, `default` to `src/`. Runner stage copies `dist/`.

## Related Documentation

- [Agent Core Package](../../packages/agent-core/README.md)
- [CLI Usage](../../tools/cli/README.md)
- [Cross-Service Flows](../../docs/CROSS-SERVICE-FLOWS.md)
