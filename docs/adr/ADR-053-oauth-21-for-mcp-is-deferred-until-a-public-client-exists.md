---
id: ADR-053
title: OAuth 2.1 for MCP Is Designed Now, Built When a Public Client Exists
status: active
provisional: true
date: 2026-12-13
---

# ADR-053: OAuth 2.1 for MCP Is Designed Now, Built When a Public Client Exists

> **Status: provisional** (`status: active` with `provisional: true`, because the ADR structural check accepts only `active`, `superseded` and `deprecated`). This ADR is doc-only (no code), written to resolve [ADR-052](ADR-052-mcp-servers-are-narrow-structured-and-scoped-by-the-callers-token.md)'s A4 and A5 gaps per #11871. Several decisions below are marked **Owner decision needed**; add `ready-for-human` and comment the open ones once this merges. Confirm or supersede this ADR once that work is designed.

## Context

[ADR-052](ADR-052-mcp-servers-are-narrow-structured-and-scoped-by-the-callers-token.md) accepted two deviations from the MCP spec while every client is a developer tool used by a known user:

- **A4.** The server forwards the caller's personal access token (PAT) to the reservations API, which the spec forbids once the upstream is a separate resource.
- **A5.** The 401 `WWW-Authenticate` carries only `realm`. The server publishes no RFC 9728 protected-resource metadata and no `resource_metadata` pointer, so a client that is not a known developer has no way to discover how to sign in.

PATs suit a developer who already has an account and a token. They do not suit a public, non-developer client (a third-party integration, a guest-facing surface, or an agent acting for someone who is not on our team). This ADR designs the OAuth 2.1 path for that case, so it is ready to build the day a public client needs it, and it does not implement anything now.

## Decision

### 1. Build now, or wait for a public client?

**Wait.** No public client exists today (ADR-052's Alternatives: "OAuth now. Deferred (A5). No public client needs it, and it adds an authorization server to run."). Running an authorization integration we do not yet need adds attack surface and maintenance cost for zero users. The trigger for building this: **a specific public client (a named third-party integration, or a non-developer-facing surface) is about to ship against this MCP server.** When that trigger fires, decisions 2 through 8 below are the plan to build from; nothing here should need to be re-litigated, only confirmed against the client's actual needs.

**Owner decision needed:** confirm this trigger is the right one, or name an earlier one (e.g. a specific partner commitment).

### 2. Which authorization server?

**Recommendation: the existing Auth0 tenant** (see `.claude/rules/gotchas-auth0-e2e.md`), not a new one. We already operate it, already have its credentials and E2E setup, and it must meet two prerequisites, which **nobody has checked against Auth0's current documentation yet** (confirm both before building):

- RFC 8414 (OAuth 2.0 Authorization Server Metadata) discovery. Auth0 publishes OIDC discovery at `/.well-known/openid-configuration`, which is a different document from the RFC 8414 path (`/.well-known/oauth-authorization-server`). Confirm which one MCP clients need and whether the tenant serves it.
- Resource-scoped access tokens for this ADR's RFC 8707 audience binding (decision 4). Auth0 scopes tokens with its `audience` parameter. Whether it accepts the RFC 8707 `resource` parameter, or needs `audience` mapped from it, must be confirmed.

Running a second authorization server would duplicate tenant configuration, user/client records and the E2E setup we already have for Auth0, for no benefit this ADR can name.

**Owner decision needed:** confirm the existing tenant has (or can get) a spare API/audience slot for this, and that routing a new class of client through it is acceptable from a cost and blast-radius standpoint — this ADR is not the place to commit spend.

### 3. Discovery

- Serve RFC 9728 protected-resource metadata at `/.well-known/oauth-protected-resource` on the MCP server's own origin, naming the chosen authorization server's issuer (decision 2) and the minimal scope set (decision 5).
- The 401 response for a missing or invalid token (ADR-052 A1) gains a `resource_metadata` pointer in `WWW-Authenticate`, alongside the existing `realm`, so a public client that gets refused can find the metadata without being told about it in advance.
- PAT callers are unaffected: `resource_metadata` is additive to the existing challenge, not a replacement for it (see decision 8).

### 4. Token validation

- Validate the access token's audience against this server's own canonical URI (the RFC 8707 resource indicator; how the chosen authorization server carries it is open, see decision 2). A token minted for a different resource is refused the same way a missing token is (ADR-052 A1): 401, no leaked detail.
- The token travels only in the `Authorization` header, never a query string (ADR-052 A2 already states this rule for PATs; OAuth tokens follow the same rule, with no exception).

### 5. Scopes

- Start with one minimal read-only scope (e.g. `mcp:read`), mirroring ADR-052 Z2's "read-only is the default."
- A write needs a second, explicit write scope. When a call needs a scope the token lacks, answer with `403` and `error="insufficient_scope"`, naming **every** scope the call needs in that one challenge (never a second round of discovering a second missing scope).
- No wildcard scope is ever issued or accepted.
- `scopes_supported` in the server metadata lists only scopes a client can actually request today — never a scope reserved for a future tool, which would let a client ask for access nothing grants yet.

### 6. Client registration

- Use Client ID Metadata Documents (CIMD, spec revision 2026-07-28), not Dynamic Client Registration (DCR), which that revision deprecates.
- **Dependency:** CIMD is a 2026-07-28 mechanism. ADR-052 pins this server to spec revision 2025-11-25 because that is the newest revision `@modelcontextprotocol/sdk` 1.32.2 speaks; moving to 2026-07-28 is the SDK v2 migration tracked separately (#11865). This ADR's OAuth work cannot ship CIMD registration before that migration lands, or lands alongside it.

**Owner decision needed:** none beyond confirming #11865 is the right place to track the dependency; this is a sequencing fact, not a choice.

### 7. Upstream calls (fixes A4)

- The MCP server stops forwarding the caller's token to the reservations API. Instead it authenticates to that API as itself, with its own machine-to-machine credential (an Auth0 client-credentials grant, scoped to exactly the calls the MCP server makes), and the caller's identity (venue id, user id) must still reach it, because the downstream API stays the authority (ADR-052 Z1). **How the reservations API would accept caller identity from a trusted service credential does not exist today and has to be designed** (an identity header it trusts only from that credential, or a token exchange). That design is an open question for the implementation ADR, not a decision made here.
- This closes the "confused deputy" shape ADR-052's Antipatterns table names for token forwarding: the reservations API now trusts a token minted for the MCP server, not a token minted for someone else that merely passed through.
- Needs a service account / client-credentials registration in the reservations API's auth setup, scoped no wider than the MCP server's own calls.

### 8. Migration

- PATs keep working for existing developer/internal callers through and after this change; OAuth is additive, not a replacement for every caller.
- **Open:** whether PAT callers also move to the service-credential path of decision 7, or keep the forwarded-PAT path (leaving A4 open for them). Choose when the implementation ADR is written; until then A4 stays a recorded deviation for PAT callers.
- A new public (non-developer) client is required to use OAuth from day one; it is never issued a PAT.
- PAT support is not sunset by this ADR. Revisit sunsetting once a public OAuth client has shipped and the known-user PAT population is understood (likely small, internal).

**Owner decision needed:** confirm "PATs stay, OAuth is additive" rather than a hard cutover, and who the known PAT users are today so a future sunset decision has a real list to work from.

## Consequences

- No code changes ship with this ADR. Building against it means: a new `/.well-known/oauth-protected-resource` route, an audience check in the token-validation path, a scope check and `insufficient_scope` challenge, CIMD-based client registration (blocked on #11865), a client-credentials grant for the server's own upstream calls, and the metadata/README updates this ADR itself makes.
- ADR-052's A4 and A5 rows now point here instead of standing as open deviations with no plan.
- Decisions 1, 2 and 8 above carry an Owner decision; the issue that tracked this ADR gets a `ready-for-human` label and a comment listing them once this merges.
- This ADR does not commit to a budget, a timeline, or new Auth0 spend; decision 2 is a recommendation pending the Owner's confirmation of capacity and cost.

## Alternatives

- **Dynamic Client Registration (DCR) instead of CIMD.** Rejected. DCR is deprecated in spec revision 2026-07-28, which this design targets; building on a deprecated mechanism now would mean migrating again almost immediately.
- **A new, dedicated authorization server instead of the existing Auth0 tenant.** Rejected for now. It would duplicate infrastructure and credentials we already run, for no requirement this ADR can name; revisit only if the existing tenant genuinely cannot serve this use case (decision 2's Owner decision).
- **Keep forwarding the caller's PAT to the reservations API, unchanged (keep A4 as a permanent deviation).** Rejected. The spec's reason for forbidding it (a confused-deputy risk once the client is not a known developer) applies exactly to the public-client case this ADR exists for; a public client is the one case A4's acceptance condition ("while every client is a developer tool used by a known user") does not cover.
- **Build OAuth 2.1 now, before any public client exists.** Rejected (decision 1). It adds an authorization integration, attack surface and maintenance cost with no current user to justify it; ADR-052 already reached this conclusion for A5, and this ADR does not revisit it.
