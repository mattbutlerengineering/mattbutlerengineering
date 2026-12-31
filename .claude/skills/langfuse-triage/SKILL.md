---
name: langfuse-triage
description: File GitHub issues for bad chat turns found in Langfuse (tool-error or thumbs-down scores), deduped by trace id, with no chat text in the body. Invoke with /langfuse-triage.
user-invocable: true
disable-model-invocation: true
---

# Langfuse Triage

Bad chat turn to GitHub issue pipeline for `/api/gen/*` chat (#11653). Reads scores through the Langfuse public API; no Langfuse MCP server is wired.

## Prerequisites

`LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` in the environment (and `LANGFUSE_BASE_URL` if not cloud). Without them, stop and report "skipped: no Langfuse credentials". Never print or log the keys.

## Workflow

1. **Fetch scores** from the last 24 h: `GET /api/public/v3/scores?fields=subject&name=tool-error` and `&name=user-feedback` (Basic auth, public key as user; v2 returns 410, #12643; trace id is `subject.id`). A thumbs-down is a `user-feedback` score of value 0 (or `false`).
2. **Select** with `selectBadTurns` from `scripts/langfuse-triage.mjs`: one entry per trace id, reasons `tool-error` and/or `thumbs-down`. Cap at 3 issues per run.
3. **Dedup** each trace id: search `langfuse`-labeled GitHub issues in every state (open and closed), then call `decideLangfuseDedup`. If the search cannot run, pass `null`: the decision is skip, never file.
4. **File** `bug,langfuse` issues, `ready` only if the cause is actionable from ids alone. Body holds the trace id line `**Langfuse trace:** <32 hex>`, the reasons, the route, the score timestamp and the Langfuse UI link. Never include prompt text, response text or feedback comments: a reader opens the trace in Langfuse.

## Rules

- No chat text, comments or user identifiers in any issue or log line.
- Trace id is the only dedup key; titles are free text.
- Zero bad turns is a valid result; say so and file nothing.
