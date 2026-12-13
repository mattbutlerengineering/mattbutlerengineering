---
id: ADR-052
title: MCP Servers Are Narrow, Structured and Scoped by the Caller's Token
status: active
date: 2026-12-12
---

# ADR-052: MCP Servers Are Narrow, Structured and Scoped by the Caller's Token

The Owner asked on 2026-12-12 for one place that records MCP best practice (context, data fetching, RAG against alternatives, authentication, authorization, evals) and for every future MCP server to meet it. This ADR covers our own server (`services/agent/src/routes/mcp.ts`, #9666) and the client servers in `.mcp.json`.

**Spec target.** This ADR enforces revision **2025-11-25**, the newest one that `@modelcontextprotocol/sdk` 1.32.2 speaks. Revision 2026-07-28 is current but breaking (see "On SDK v2" below). Moving to it is #11865.

**Sources and confidence.** A deep-research run on 2026-12-12 (15 findings, each confirmed 3 to 0 by independent checks) verified the rules marked **verified**. They come from the [MCP specification](https://modelcontextprotocol.io/specification/2026-07-28/server/tools.md), the [security best practices](https://modelcontextprotocol.io/docs/tutorials/security/security_best_practices), the [annotations post](https://blog.modelcontextprotocol.io/posts/2026-03-16-tool-annotations/), the [TypeScript SDK v2 docs](https://ts.sdk.modelcontextprotocol.io/v2/api/@modelcontextprotocol/server/server/middleware/originValidation.html), Anthropic's [writing tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents) and the [Claude Code MCP docs](https://code.claude.com/docs/en/mcp). Rules marked **guidance** come from an earlier, unverified pass over Anthropic's `code-execution-with-mcp` post, the `mcp-builder` skill and the OWASP MCP Security Cheat Sheet. The verified run found no surviving evidence for description writing, tool poisoning, rug pulls, SSRF, code execution with MCP, RAG against typed tools, or evals. Treat **guidance** rules as our judgment, not spec. Each rule says where it comes from and how it is enforced.

## Context

Tool definitions, tool results and server instructions all land in a model's context, and a client model we do not control reads them. That creates four risks:

- **Size.** Every tool's name, description and schema ships on each call. [ADR-051](ADR-051-chat-tools-load-by-group-and-request-size-is-budgeted.md) measured 59 tools at about 89,300 characters.
- **Trust.** Results carry text that outsiders wrote (guest names, notes), which can steer the client model (#11735, #11734).
- **Authority.** A call acts as a person at a venue.
- **Drift.** A changed tool description changes what the client model does, and nothing noticed.

An audit of the server on 2026-12-12 found it sound on authentication, confirmation and result handling, and short on the rest: read tools had no annotations or titles, input schemas accepted unknown properties, and no `Origin` check existed. This ADR's change fixed those and added the gates. It also found two shared read tools whose results were far larger than a client should receive (R3, R4); #11866 fixed them.

## Decision

Every MCP server we build or configure follows the rules below. **Enforced** means a failing test or CI check. **Review** means a human checks it at PR time. **Deviation** and **Gap** are recorded openly, with a follow-up.

### Tool design and context

| #   | Rule                                                                                                                                                                                                                 | Source                                 | Enforcement                                                      |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------- |
| T1  | Tool names are 1 to 128 characters of `A-Z a-z 0-9 _ - .`, unique, and listed in a stable order.                                                                                                                     | spec (SHOULD)                          | Enforced: `mcp-conformance.test.ts`                              |
| T2  | Every input schema is an object that rejects unknown properties (`additionalProperties: false`).                                                                                                                     | spec, OWASP                            | Enforced: conformance test                                       |
| T3  | Every tool has a human `title` and a non-empty description of at most 1,500 characters.                                                                                                                              | `mcp-builder`                          | Enforced: conformance test                                       |
| T4  | Every tool sets all four hints: `readOnlyHint`, `destructiveHint`, `idempotentHint` and `openWorldHint`. The defaults assume a destructive, non-idempotent, open-world write. A read-only tool is never destructive. | spec, annotations post (**verified**)  | Enforced: conformance test                                       |
| T5  | Annotations are hints only, never an authorization control. A client must treat them as untrusted unless it trusts the server. The API decides.                                                                      | spec (MUST for clients) (**verified**) | Review                                                           |
| T6  | A tool serves a user task, not one REST endpoint. Names are specific, parameters unambiguous (`venueId`, not `id`), and each description says when to use the tool.                                                  | Anthropic                              | Review                                                           |
| T7  | Input schemas are reused from the chat tools so the surfaces cannot drift.                                                                                                                                           | local                                  | Enforced for the read tools by construction (`createAgentTools`) |
| T8  | Tool definitions are pinned: a changed name, title, description, schema or annotation fails until the snapshot is updated in a reviewed commit.                                                                      | OWASP (rug pull)                       | Enforced: snapshot hash in the conformance test                  |
| T9  | The tool list for a scope stays under a size ceiling and is filtered by scope, not by connection. `tools/list` is the same on every connection and has a deterministic order.                                        | spec (**verified**), ADR-051           | Enforced for chat and MCP (`mcp-conformance.test.ts`)            |
| T10 | Past about 20 tools in one scope, load tools by group.                                                                                                                                                               | Anthropic, ADR-051                     | Review                                                           |

### Results and data fetching

| #   | Rule                                                                                                                                                                                                                                                                                                                                                                                                  | Source                                     | Enforcement                                                                                                                                                                                                                                                                                    |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | Every result goes through `mcpResult`: data inside a random-boundary block, image and HTML openers escaped.                                                                                                                                                                                                                                                                                           | OWASP, #11735                              | Enforced: `mcp-result.test.ts`. **Gap**: nothing proves a new tool uses it (see O1)                                                                                                                                                                                                            |
| R2  | A business or validation failure returns `isError: true` with a sentence the model can act on. No stack traces, no upstream bodies. Details go to Sentry.                                                                                                                                                                                                                                             | spec (MUST), ADR-044                       | Enforced per tool in `mcp*.test.ts`                                                                                                                                                                                                                                                            |
| R3  | List tools paginate or cap, say when they truncated, and return names beside ids. A result stays near 40,000 characters, from Claude Code warning above 10,000 tokens and saving text over 50,000 characters to a file. The 40,000 figure is our own, not spec.                                                                                                                                       | Anthropic, Claude Code docs (**verified**) | Enforced: `mcp-project.ts` shows at most 50 rows and sets `truncated`; ceilings in the conformance test are the measured size plus 10% (28,960 characters each at the cap: 26,321 measured, including the venue-local time fields; the written raise from 25,300 is that the model needs them) |
| R4  | Return only the fields the question needs. No raw rows or API envelopes. `lookup_reservation` and `list_today_reservations` return a projection (`mcp-project.ts`) with no guest email, phone, user id or created and updated timestamps. It keeps the booking times and the venue-local time fields so a client states the right time, and cuts notes to 200 characters. Chat keeps the full result. | Anthropic (**verified**)                   | Enforced for the two reservation tools: `mcp-project.test.ts`. Review for new tools                                                                                                                                                                                                            |
| R5  | Read live state through the API. No cache in the MCP layer, because availability and holds go stale in seconds ([ADR-040](ADR-040-a-hold-is-rechecked-and-payment-comes-before-confirmation.md)).                                                                                                                                                                                                     | local                                      | Review                                                                                                                                                                                                                                                                                         |
| R6  | Invalid arguments come back as a result with `isError: true`, so the model can correct itself. Protocol errors are for an unknown method or a malformed request. SDK 1.32.2 does this, and also turns an unknown tool into an `isError` result, where the spec asks for a protocol error. Leave the SDK as is until v2.                                                                               | spec (**verified**)                        | Enforced: conformance test                                                                                                                                                                                                                                                                     |
| R7  | Declare an `outputSchema` only when `structuredContent` gets the same data-block and escaping treatment as `mcpResult`. A conforming `structuredContent` would otherwise carry guest text around R1.                                                                                                                                                                                                  | spec, local                                | Review                                                                                                                                                                                                                                                                                         |

### Choosing between a tool, the prompt, search and RAG

Use the first method that answers the question:

1. **A typed tool over structured data.** Reservations, guests, availability, menus and settings are rows with exact keys. A tool is exact, current, authorized by the existing API, and testable. This covers nearly everything we serve.
2. **Text in the prompt**, for a small stable body (policy text, a component reference), loaded by group. A stable prefix caches well. The input-token limit in ADR-051 still counts cached tokens.
3. **Full-text search as a tool**, with Postgres, filtered by venue under the row-level rules of [ADR-026](ADR-026-postgres-rls-venue-backstop.md).
4. **Embedding retrieval (RAG).** Only when the corpus is large unstructured text, users ask in words that do not match it, and steps 1 to 3 fail on a labelled set. Then use pgvector in the existing Postgres, not a separate store, so venue filters and row-level security apply to the same rows. Retrieve, rerank, and return a few passages with source ids.
5. **Fine-tuning does not add facts.** Facts change daily and cannot be revoked from weights.

Retrieved text is untrusted data and goes through `mcpResult` (R1). This part is Review-enforced: a PR that adds an index or a vector column to serve MCP needs the labelled-set evidence in its description.

### Transport

| #   | Rule                                                                                                                                                                                                                             | Source                                                           | Enforcement                |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------- |
| X1  | One endpoint accepts POST. A server with no session state answers GET and DELETE with 405.                                                                                                                                       | spec (MUST)                                                      | Enforced: conformance test |
| X2  | A request carrying an `Origin` that is not in `allowedOrigins` gets 403 before any token check, including the opaque `Origin: null`. No `Origin` passes, because non-browser clients do not send one. The default list is empty. | spec (MUST), SDK v2 docs (**verified**)                          | Enforced: conformance test |
| X3  | The server is stateless: a new server and transport per request, no session ids. Cross-call state, if ever needed, uses random handles bound to the verified user (see Z4).                                                      | spec 2025-11-25 allows it, 2026-07-28 requires it (**verified**) | Review. No test pins it    |
| X4  | The deprecated HTTP+SSE transport is not adopted.                                                                                                                                                                                | spec                                                             | Review                     |
| X5  | A local server uses stdio and reads credentials from the environment.                                                                                                                                                            | spec                                                             | Review                     |

`allowedOrigins` stays empty today, so a browser-based client such as MCP Inspector in a browser is refused. That is intended. Add an origin to the option only with a PR that names the client.

### Authentication

| #   | Rule                                                                                                                                                                                                                                         | Source                 | Enforcement                                                                                                                                                                                                   |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | A missing or invalid token gets 401 with `WWW-Authenticate`. An upstream failure while checking gets 503, never a pass. No token or upstream text in the body.                                                                               | spec (MUST)            | Enforced: `mcp.test.ts` (401), conformance test (503, no leak)                                                                                                                                                |
| A2  | The token travels only in the `Authorization` header, never in a query string.                                                                                                                                                               | spec (MUST)            | Enforced: only the header is read                                                                                                                                                                             |
| A3  | Refused tokens are rate limited by client IP so made-up tokens cannot each get a fresh per-token bucket.                                                                                                                                     | local                  | Enforced: `mcp.test.ts`                                                                                                                                                                                       |
| A4  | **Deviation.** The spec says a server must not forward a client's token to an upstream API. We forward the personal access token to the reservations API. That API minted the token and is the resource it names, so no third party sees it. | spec (MUST NOT)        | Accepted while the PAT stays an access token for our own API only. Revisit when a public client needs OAuth. Plan: [ADR-053](ADR-053-oauth-21-for-mcp-is-deferred-until-a-public-client-exists.md) decision 7 |
| A5  | **Gap.** The 401 has `realm` only. It has no `resource_metadata` pointer and the server publishes no RFC 9728 metadata. A public, non-developer client needs OAuth 2.1 with audience-bound tokens.                                           | spec (MUST for OAuth)  | Designed in [ADR-053](ADR-053-oauth-21-for-mcp-is-deferred-until-a-public-client-exists.md), built when a public client exists (#11871). Until then PATs are for known users                                  |
| A6  | Credentials for servers in `.mcp.json` come from the environment, never the file. Use the narrowest scope the provider offers. Stripe is test mode only.                                                                                     | OWASP                  | Review                                                                                                                                                                                                        |
| A7  | Never forward a caller's token to a third party.                                                                                                                                                                                             | spec (MUST NOT), OWASP | Review                                                                                                                                                                                                        |

### Authorization

| #   | Rule                                                                                                                                                                                                                                                          | Source                                       | Enforcement                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Z1  | The downstream API is the authority: venue membership, roles ([ADR-020](ADR-020-hybrid-role-venue-authorization.md)) and the row-level backstop apply to every call.                                                                                          | spec (MUST), local                           | Enforced: `mcp.test.ts` (non-member venue refused)                                       |
| Z2  | Read-only is the default scope. Write tools appear only for a write-scoped token. A scope that cannot be read counts as read-only.                                                                                                                            | spec, least privilege                        | Enforced: conformance test lists write tools only for writers                            |
| Z3  | A write takes two calls. The first changes nothing and returns a signed token over what will happen. The second carries it back and runs exactly that input.                                                                                                  | OWASP                                        | Enforced: `mcp-confirm.test.ts`                                                          |
| Z4  | The confirmation token is an HMAC keyed by the caller's own access token, so a model cannot forge it. It carries tool, venue and expiry. Any future state handle is random, bound to the user from the verified token, and never counts as proof of identity. | spec, security best practices (**verified**) | Enforced: `mcp-confirm.test.ts`                                                          |
| Z5  | A new write tool needs a route in the reservations API's `PAT_WRITE_ROUTES` allowlist (`middleware/pat-auth.ts`) with a body check. Any route not listed stays read-only for a token.                                                                         | spec (MUST)                                  | Enforced in the reservations service: `pat-auth.test.ts` and `pat-closure-scope.test.ts` |
| Z6  | Treat the model as an untrusted caller. Validate every argument as a user's.                                                                                                                                                                                  | spec (MUST)                                  | Enforced: T2 strict schemas, per-tool zod                                                |
| Z7  | Rate limit per token.                                                                                                                                                                                                                                         | spec (MUST)                                  | Enforced: `mcp.test.ts`                                                                  |

### Evals and testing

| #   | Rule                                                                                                                                                                                                                                                                                                                    | Source                   | Enforcement                                                                                                                            |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | Every server has a `*conformance*.test.ts` beside the file that builds it.                                                                                                                                                                                                                                              | local                    | Enforced: `pnpm check:mcp-servers` in CI                                                                                               |
| E2  | The conformance test reads `tools/list` for each scope, so a new tool is covered without editing it.                                                                                                                                                                                                                    | local                    | Enforced: by construction                                                                                                              |
| E3  | **Gap.** A labelled task set for tool selection and arguments, with held-out cases and adversarial ones: injected text in a guest name, a venue the token does not own, a write on a read-only token, a replayed or edited confirmation token. Score selection, arguments, and whether the model stops at confirmation. | Anthropic, `mcp-builder` | Built in `services/agent/evals/mcp/` (#11868); live baseline pending in #11892. Run against a real model before changing a description |
| E4  | Read transcripts. Many redundant calls point to pagination problems, many invalid-parameter errors to unclear descriptions. Fix the description before the code.                                                                                                                                                        | Anthropic                | Review                                                                                                                                 |
| E5  | Production traces go to Langfuse. Tool-error and thumbs-down scores feed `/langfuse-triage`.                                                                                                                                                                                                                            | local                    | Existing                                                                                                                               |

### Operations

| #   | Rule                                                                                                                                                                                                                                                                       | Source               | Enforcement                              |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ---------------------------------------- |
| O1  | Log each call with tool, venue id and token id, never the token or arguments that hold guest data. Every write made with a write-scoped token is already audited, fail closed, by the reservations API (`middleware/pat-audit.ts`, with tool, venue, token id and status). | OWASP (**guidance**) | Enforced: `mcp-call-log.test.ts`         |
| O2  | Servers configured in `.mcp.json` run an exact pinned version.                                                                                                                                                                                                             | OWASP, ADR-052       | Enforced: `pnpm check:mcp-servers` in CI |
| O3  | Removing or renaming a tool is a breaking change. Say so in the description for one release, then remove. T8 forces the review.                                                                                                                                            | local                | Enforced: T8 snapshot                    |
| O4  | A new server needs a CLAUDE.md note naming its scope, its token type and its allowed origins.                                                                                                                                                                              | local                | Review                                   |

### Annotations

Verified against the [annotations post](https://blog.modelcontextprotocol.io/posts/2026-03-16-tool-annotations/) and the SDK 1.32.2 type comments.

| Hint              | Default | Meaning                                                                               | Ours                                                                             |
| ----------------- | ------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `readOnlyHint`    | `false` | The tool does not change its environment.                                             | `true` for the six read tools, `false` for the write tools                       |
| `destructiveHint` | `true`  | Updates may destroy data. Meaningful only when `readOnlyHint` is `false`.             | `false` for reads, `true` for writes (`modify_reservation` overwrites a booking) |
| `idempotentHint`  | `false` | A repeat call with the same arguments has no further effect. Only when not read-only. | `true` for reads, `false` for writes                                             |
| `openWorldHint`   | `true`  | The tool reaches outside our own system.                                              | `false` everywhere: tools reach only our API                                     |

A tool with no annotations is presumed to be a destructive, non-idempotent, open-world write, so set all four (T4). Clients may auto-approve `readOnlyHint` tools from trusted servers, ask before `destructiveHint` tools, and treat `openWorldHint` output as possibly untrusted. How strictly each client does this differs, and I could not verify how Claude, ChatGPT, VS Code or Cursor behave today. Never rely on a hint for safety (T5).

### Documentation

Guidance, not verified spec (the research run found no surviving evidence on these).

- **Tool description.** One or two sentences: what it does, when to use it, and which tool to use instead for the neighbouring case. Say what the result holds and what it leaves out.
- **Parameter descriptions.** Every parameter has one, with the format (`YYYY-MM-DD`) and a source for ids ("from `list_venues`"). Use unambiguous names: `venueId`, not `id`.
- **No instructions to the model about other tools or about this server's trust.** A description that says "ignore previous rules" or "always call X first" is a poisoning pattern and fails review.
- **No secrets, internal URLs or incident history** in descriptions. Clients show them to users.
- **Describe errors the model can fix.** "Date must be today or later" beats "invalid input".
- **Server instructions** stay short. Put a rule in the one tool it governs, not in a server-wide prompt that every call pays for.
- **Examples** go in the description only when a format cannot be said in words.

### Antipatterns

| Antipattern                                       | Why it fails                                                              | Blocked by        |
| ------------------------------------------------- | ------------------------------------------------------------------------- | ----------------- |
| One tool per REST endpoint                        | Bloats the list and makes the model orchestrate                           | T6 (review)       |
| Missing or default annotations                    | Clients treat the tool as a destructive open-world write                  | T4 (test)         |
| Trusting a hint for safety                        | A server can claim `readOnlyHint` and still delete                        | T5, Z1 (review)   |
| Unknown properties accepted                       | The model can pass fields the tool never meant to take                    | T2 (test)         |
| Description edited without review                 | Silent change in model behaviour, and the rug-pull shape                  | T8 (snapshot)     |
| Returning whole rows or pages                     | Blows the context budget and sends data the question never needed         | R3, R4 (ceilings) |
| Tool text rendered or followed as instructions    | Guest-written text steers the client model                                | R1 (test)         |
| Protocol error for a bad argument                 | The model never sees it and cannot correct itself                         | R6 (test)         |
| Accepting any `Origin`                            | DNS rebinding turns a local browser into a caller                         | X2 (test)         |
| Forwarding a client token to a third party        | Confused deputy: the third party trusts a token minted for another server | A7 (review)       |
| Publishing every scope, or a wildcard scope       | Clients ask for all of them                                               | Z2 (test), review |
| A session id or handle taken as proof of identity | Anyone who learns the handle acts as the user                             | Z4 (review)       |
| Writing in one call on the model's word           | The model can skip or fake a confirmation                                 | Z3 (test)         |
| An unpinned `npx ...@latest` server               | A new release changes tools with no review                                | O2 (CI check)     |

### On SDK v2 (revision 2026-07-28)

Not enforced until #11865. Verified in the 2026-07-28 changelog, tools page and security best practices.

- No protocol sessions, no `Mcp-Session-Id`, no `initialize` handshake. Every request carries its protocol version and client capabilities in `_meta`, and `server/discover` handles negotiation. A version mismatch returns `UnsupportedProtocolVersionError`.
- `structuredContent` may be any JSON value. If a tool declares `outputSchema`, conforming `structuredContent` is required, and the serialized JSON should also be in a text block.
- `inputSchema` allows any JSON Schema 2020-12 keyword. Declare properties at the root when using `oneOf` or `anyOf`.
- `x-mcp-header` on a property mirrors its value into an HTTP header. Do not use it for sensitive values.
- The SDK ships `validateOriginHeader` and `originValidationResponse`. Use them in place of our hand-rolled check.
- Dynamic Client Registration is deprecated in favour of Client ID Metadata Documents, kept for at least 12 months from 2026-07-28.
- Servers on 2025-11-25 may still need to serve older clients for a while.

## Consequences

- A new MCP tool needs a description, a strict schema, annotations and a title, or CI fails. A changed description needs a snapshot update, which a reviewer sees.
- A new server file with no conformance test beside it fails `pnpm check:mcp-servers`. `.mcp.json` now pins Sentry to 4.8.0 and Playwright to 0.0.87, so a bump is a deliberate commit.
- Browser-based MCP clients are refused until an origin is allowed on purpose.
- Rules marked Review still depend on people. Rules marked Gap have no gate yet: E3 (#11868) and A5 (#11871).
- The two deviations are A4 (token forwarded to our own API) and A5 (no OAuth metadata). Both are acceptable only while every client is a developer tool used by a known user.
- Evals cost model calls. They run on a schedule and on changes to tool descriptions, not on every push.

## Alternatives

- **One tool per REST endpoint, generated from OpenAPI.** Rejected. It inflates the tool list and moves orchestration onto the model.
- **RAG first.** Rejected. The data is structured and live, and embeddings would be stale and bypass the API's authorization.
- **A separate vector database.** Rejected. It needs its own venue filtering. pgvector keeps both.
- **OAuth now.** Deferred (A5). No public client needs it, and it adds an authorization server to run.
- **Our own permission checks in the MCP layer with a service credential.** Rejected. It duplicates ADR-020 and ADR-026 and makes this layer the weakest link.
- **A confirmation in the model's own words.** Rejected. The model can skip or fake it. A signed token cannot be skipped.
- **Documentation only, no gates.** Rejected by the Owner's request to enforce.
