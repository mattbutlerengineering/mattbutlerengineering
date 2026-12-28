---
id: ADR-065
title: Chat Prompt and Tool Changes Are Always Eval-Gated
status: active
date: 2026-12-13
---

# ADR-065: Chat Prompt and Tool Changes Are Always Eval-Gated

Refs #12029, #12065. Tracker #12009. Builds on the chat golden-transcript eval (#11914) and [ADR-051](ADR-051-chat-tools-load-by-group-and-request-size-is-budgeted.md).

## Context

`.github/workflows/chat-eval.yml` runs the chat eval only when a PR touches a file in `services/agent/evals/chat/trigger-paths.json`. The gate protects nothing for a file outside that list. Chat tools are added as new `gen-agent-*.ts` files, and nothing forced the list to grow with them: `gen-agent-explain-availability-tool.ts` (a singular `-tool.ts`, so the `gen-agent-*-tools.ts` glob missed it) shipped uncovered.

## Decision

`scripts/check-chat-eval-paths.mjs`, run by `pnpm repo-audit`, requires every non-test `services/agent/src/routes/gen-agent-*.ts` file, plus `gen-form-fill-tools.ts`, `gen-field-descriptors.ts`, `gen-runner.ts`, `gen-text-scrub.ts`, `gen-stream.ts` and `gen-provider.ts`, to match a pattern in `trigger-paths.json`. A new file that matches nothing fails CI, so the author either adds it to the trigger list (and `chat-eval.yml`, pinned equal by `chat-eval-workflow.test.mjs`) or consciously allowlists it.

Known gaps sit in `scripts/chat-eval-paths-allowlist.json`, a ratchet: an entry that is now covered, or whose file is gone, also fails until removed, so the list only shrinks.

## Rejected options

- **Tool-schema snapshot:** catches a changed tool definition, not a changed prompt, a provider swap or a stream change, and needs a reviewed snapshot update on every harmless edit.
- **Prompt-diff bot:** advisory, runs after the PR exists and costs Actions minutes. The fault is a coverage hole in the trigger list, which a static path check finds in seconds.
- **Trigger on all of `services/agent/src/**`:** runs the eval for unrelated route work and burns paid CI.

## Consequences

The check lives in `scripts/check-chat-eval-paths.mjs`. It checks coverage of paths, not that the eval scores well; the scorer and baseline are unchanged.

## Enforcement

[`services/agent/src/routes/gen-agent-tools.snapshot.test.ts`](../../services/agent/src/routes/gen-agent-tools.snapshot.test.ts) snapshots the name, description and input schema of every chat tool, and fails if a tool sits in no group or in two. A tool change shows in the snapshot diff for reviewers, next to the tool source edit that already trips the chat-eval path gate (#12070). It supplements the path check and does not replace it: the "Tool-schema snapshot" option above was rejected as the only guard, since it misses prompt, provider and stream changes.
