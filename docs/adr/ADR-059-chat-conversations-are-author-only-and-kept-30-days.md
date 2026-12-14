---
id: ADR-059
title: Chat Conversations Are Author-Only, Kept 30 Days and Never Logged
status: active
date: 2026-12-13
---

# ADR-059: Chat Conversations Are Author-Only, Kept 30 Days and Never Logged

Decided on #12035; built in #12061 (storage and routes). Retention job and owner purge: #12062. Panel sync: #12063.

## Context

The chat panel keeps its thread in the browser, so a reload or a second device loses it. Venues want to find what they asked yesterday. Messages hold guest names and booking details, so storing them needs a clear privacy rule.

## Decision

- **Model:** `ChatConversation` (`chat_conversations`) and `ChatConversationMessage` (`chat_conversation_messages`, cascade delete) in the agent service's database. A message is addressed by `(conversationId, idempotencyKey)`, so a resent append stores one row, last write wins. `position` is unique per conversation and a racing append retries on the unique index.
- **Visibility:** author only. Every repository call takes `userId` and `venueId` and filters on both with the id. There is no tenant RLS, as with `gen_confirmed_runs`, because the agent service has no tenant context. A wrong user, wrong venue or unknown id answers 404 with an empty body, so a probe learns nothing.
- **Venue access:** each route first reads the venue with the caller's own token; a refusal is a 404.
- **Retention:** 30 days from `updatedAt`. The author deletes their own thread (hard delete). The venue owner purges with an audit entry. Both are built in #12062, not here.
- **Proposal state:** `pending` moves once to `confirmed`, `cancelled` or `unconfirmed`. `unconfirmed` is terminal and is never re-run. A second move answers 409.
- **Privacy:** message text and titles are never logged and never sent to Sentry or Langfuse; logs carry conversation ids and counts only. Stored history is not sent to the model (ADR-051 still budgets that).
- **Limits:** 32 KB per message, 1000 messages per conversation, a per-user rate limit.

## Consequences

Threads survive reloads and devices. The cost is a table of guest-adjacent text, hence author-only access, a 30-day clock and a log rule that tests pin (`chat-conversations.test.ts`).

## Alternatives

- **Venue-wide visibility:** rejected; chats hold one person's questions about guests.
- **Row-level security:** rejected; the agent service has no tenant context to set.
- **Keep history in the browser only:** rejected; it is lost on reload or device change.
