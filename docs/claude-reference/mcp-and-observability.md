# Claude Code Reference — MCP Servers & Observability

Back to [docs/claude-reference.md](../claude-reference.md). Guarded by `scripts/check-mcp-json-wiring-documented.mjs` — keep the `## MCP Servers & Observability` heading exact.

## MCP Servers & Observability

The Stripe test-mode-only rule stays in the root [CLAUDE.md § MCP Servers & Observability](../../CLAUDE.md#mcp-servers--observability).

- **Langfuse:** `/api/gen/*` chat turns traced when `LANGFUSE_PUBLIC_KEY` + `LANGFUSE_SECRET_KEY` are set. Without `LANGFUSE_PUBLIC_KEY` no prompt or response text is recorded or exported; the `gen.<route>` span (ids and form name, no text) still goes to the OTLP endpoint when `OTEL_EXPORTER_OTLP_ENDPOINT` is set. With the key set, that text goes to Langfuse and also to the OTLP endpoint if one is set. Each turn is a `gen.<route>` span with prompt and response, grouped into a Langfuse session by the `conversationId` that rialto's `useChatStream` sends (#11168). Read sessions in the Langfuse UI or its public API (`/api/public/sessions`, `/api/public/traces`); no Langfuse MCP server is wired (the official one covers prompts, and community ones would hold the secret key).
- **Sentry:** errors only (free plan, no tracing). Wired as a project-level server in `.mcp.json` (`npx @sentry/mcp-server`, authenticated via the `SENTRY_ACCESS_TOKEN` env var — same secret `sentry-triage.yml` and the `sentry-triage` skill use), not the user-level OAuth-login MCP.
- **Semgrep:** CLI only (pre-commit + CI), no MCP server.
- **Playwright:** shared browser tooling via `.mcp.json` for `/site-audit` and E2E.
