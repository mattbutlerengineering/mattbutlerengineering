---
id: ADR-051
title: Chat Tools Load by Group and Request Size Is Budgeted
status: active
date: 2026-12-08
---

# ADR-051: Chat Tools Load by Group and Request Size Is Budgeted

## Context

Every `POST /api/gen/agent` model call sent all 59 tools and every domain's guidance, about 89,300 characters before any conversation, again on each step. The production provider limits input tokens per minute and counts cached tokens toward that limit, so the limit ran out (#11378). Caching cannot fix this; only sending less can. Nothing stopped the next tool from making every request bigger.

## Decision

- Chat tools belong to a core set or to exactly one group, listed with its guidance in `services/agent/src/routes/gen-agent-tool-groups.ts`.
- A call offers core, the current page's groups, the confirmed tool's group, groups loaded earlier in the run, and `load_tools`.
- `load_tools` is read only and chat only. It names the groups and returns their guidance. MCP keeps getting every tool.
- Safety rules (confirmation, unsure saves, never claiming a write) stay in the core prompt.
- `gen-request-size.test.ts` holds a ceiling per page, set at the measured size plus 10%. Raising one needs a written reason; otherwise ceilings only go down. It also fails when a tool is in no group.

## Consequences

- Step 1 sends about 50,000 to 67,000 characters.
- A request outside core and the page costs one extra step, so chat `maxSteps` is 6.
- Loaded groups last one run. A later message loads them again.
- Whether the model reliably calls `load_tools` has not been measured against a real model.
- The component reference (about 16,000 characters) is still sent whole, because `render_component` accepts any catalog type.
