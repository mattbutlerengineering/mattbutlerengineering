# Per-agent identity (Workload Authorization Grant) for the MCP server — December 2026

Evaluation for #11608: should our MCP server accept the Workload Authorization Grant (WAG), so each agent calls it under its own identity? **Verdict: not now.** Use one personal access token per agent until the triggers below are met. Nothing in this evaluation changes code or config.

Method: `origin/main` source, the IETF datatracker and draft text, Anthropic, MCP and Auth0 docs, read 2026-12-09. Nothing was run against Managed Agents or production.

## Current State

The issue says the MCP server and backend APIs use shared tokens. For caller authentication, they do not.

| Surface                          | How it authenticates today                                                                                           |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| MCP server (`POST /api/gen/mcp`) | The user's own personal access token (`mbe_pat_…`), forwarded to the reservations API, which decides                 |
| Token storage and lifetime       | SHA-256 hash only; revocable one at a time; expiry optional (the settings form preselects 90 days); 10 active a user |
| Token permissions                | The owner's venue memberships; read-only by default; write scope limited to an allowlist (move, pause, resume)       |
| Audit                            | Each write by a write-scoped token records token id, user, route, venue, input and status; reads are not recorded    |
| Backend APIs                     | Per-user Auth0 JWT (RS256, issuer and audience checked); reservations also accepts the access tokens above           |
| Inbound webhooks                 | HMAC signing secrets per sender (GitHub, remediation, Stripe); not agent calls                                       |

Sources: `services/agent/src/routes/mcp.ts`, `services/reservations/src/middleware/pat-auth.ts` and `pat-audit.ts`, `services/reservations/src/services/access-token.ts`, `packages/auth/src/fastify/plugin.ts`.

So per-credential revocation already exists, and writes are already attributed to a token. What we lack is an identity for an agent that is **not** a person: every token acts as the user who minted it.

## What WAG is

| Fact          | Detail                                                                                                                                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Draft         | [`draft-carleton-workload-authz-grant-02`](https://datatracker.ietf.org/doc/draft-carleton-workload-authz-grant/), 2026-11-02, expires 2027-05-06. Individual submission: not a working group document, "no formal standing"                                             |
| Authors       | Anthropic, OpenAI, Okta, Defakto, Ping Identity                                                                                                                                                                                                                          |
| Mechanism     | A platform signs a JWT naming one agent; the agent exchanges it (`jwt-bearer` grant) for an access token at an authorization server that trusts that platform's issuer. No per-agent registration                                                                        |
| Scope         | Agents acting on their own behalf. Acting for a user is out of scope                                                                                                                                                                                                     |
| Still open    | Whether to require proof of possession, and whether servers must reject a replayed `jti`                                                                                                                                                                                 |
| MCP           | [Workload Identity Federation](https://github.com/modelcontextprotocol/ext-auth/blob/main/specification/experimental/workload-identity-federation.mdx) extension, marked experimental                                                                                    |
| Anthropic     | [Announced 2026-12-08](https://claude.com/resources/articles/workload-authorization-grant). Managed Agents access is [by request, in beta](https://platform.claude.com/docs/en/managed-agents/workload-authorization-grants); Claude Tag uses a different token format   |
| Who accepts   | Datadog and PostHog MCP servers, per Anthropic's announcement                                                                                                                                                                                                            |
| Server checks | [Anthropic's guide](https://platform.claude.com/docs/en/managed-agents/accept-workload-authorization-grants): issuer, ES256 signature, `typ`, audience, time (grants live at most 45 s), resource, agent policy by `iss` + `sub` (not issuer alone), scope, unused `jti` |

## What adopting it would take

| Work                | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| MCP authorization   | The [MCP spec](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) requires Protected Resource Metadata, audience-bound tokens and no forwarding of the caller's token upstream. We have a different, simpler scheme: a first-party token passed to our own API                                                                                                                                                                                      |
| Token endpoint      | Something must verify grants and issue tokens. We found no Auth0 documentation of WAG support; its [`jwt-bearer` support](https://auth0.com/docs/api/authentication/cross-app-access/get-token) is for Cross App Access, where an enterprise IdP asserts an end user, and the [resource side](https://auth0.com/docs/ai-agents-mcp/cross-app-access/resource-app) is Early Access on Enterprise and B2B plans. We would be writing and operating an authorization server piece |
| Agent principal     | Venue access is keyed on a user `sub`. Agents need their own records, venue grants, an admin screen to register a customer's issuer, and revocation                                                                                                                                                                                                                                                                                                                            |
| Replay and keys     | A `jti` store, issuer key fetch and rotation                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Audit and isolation | Record `iss` + `sub`; carry the agent through venue scoping and row-level security                                                                                                                                                                                                                                                                                                                                                                                             |

That is a new authentication path into venue and guest data, built on a draft that can change, for a caller we have no example of.

## The issue's three asks

| Ask                                       | Answer                                                                                                                                                                               |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Validate the grant per agent id           | Right requirement if adopted: both the draft and Anthropic identify an agent by `iss` + `sub`                                                                                        |
| Short-lived tokens with replay protection | Comes with WAG. Access tokens today are long-lived bearers by design, for clients a person configures once; an expiry is available now                                               |
| Log agent id on calls                     | Covered for writes when each agent has its own token: the audit row's token id identifies it. Recording reads too is a small separate change, worth doing only if someone needs them |

## Recommendation

1. **Do not adopt WAG now.**
2. **Today:** an agent that needs our MCP server gets its own named token, read-only unless it must write, with an expiry. Managed Agents can hold it as a [`static_bearer` vault credential](https://platform.claude.com/docs/en/managed-agents/vaults), one vault per agent (documented, not tested against our server).
3. **Revisit** when a venue wants an agent that acts for no particular person to reach our MCP server, **and** either the draft is adopted by an IETF working group or our identity provider can do the exchange for us. Check by the draft's expiry (2027-05-06) at the latest.

## Not verified

- Whether the OAuth working group has a call for adoption open: the mailing list archive refused automated access. The datatracker shows an individual draft with no stream.
- Datadog's and PostHog's support from their own docs; only Anthropic's statement.
- Okta or Defakto behaviour as an authorization server for these grants.
- Whether anyone uses our MCP server today (no production data read).
