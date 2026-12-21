# tRPC vs Fastify + `defineEndpoint` + OpenAPI — December 2026

Evaluation for #12959: should we adopt tRPC instead of our Fastify + Zod + OpenAPI stack? **Verdict: stay on Fastify + Zod `defineEndpoint` + OpenAPI, and close the remaining contract-safety and ergonomics gaps directly.**

## Current State

| Item              | Value                                                                                                                               |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Endpoint contract | `packages/types/src/endpoints/define.ts` — single Zod definition for method, path, params, query, body, headers, and status replies |
| Server adapter    | `registerEndpoint()` (`@mbe/service-bootstrap`) — derives Fastify schemas, OpenAPI 3.0 output, and typed handler generics           |
| Client adapter    | `ApiClient.call()` (`@mbe/api-client`) — interpolates params, serializes body/query/headers, validates 2xx response via Zod         |
| Route contract    | ADR-068 Fastify `onRoute` assertions (schema, auth, rate limit, RFC 9457 problem responses) + `tools/route-contract` owner/parity   |
| React Query DX    | `apps/hospitality/src/hooks/create-query-hook.ts` — `endpointQueryKey` / `endpointQueryOptions` over `EndpointDefinition`           |

## Comparison

| Requirement                                        | Fastify + `defineEndpoint` + OpenAPI                              | tRPC                                                     |
| -------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------- |
| Single-source-of-truth Zod input/output contract   | Yes (`defineEndpoint` shared by server and client)                | Yes (router procedures shared by server and client)      |
| Compile-time param/query/body/response types       | Yes, zero codegen                                                 | Yes, zero codegen                                        |
| Standard REST URLs & path versioning (ADR-007)     | Yes (`/api/v1/...`, `/public/v1/...`)                             | No (RPC procedure paths by default; needs extra adapter) |
| RFC 7807 / 9457 Problem Details (ADR-002/008)      | Native (`problem()` responses, `application/problem+json` checks) | Needs custom error formatter + non-standard envelope     |
| Generated OpenAPI 3.0 for external/MCP callers     | Native (`@fastify/swagger`)                                       | Requires third-party adapter (`trpc-to-openapi`)         |
| Fastify `onRoute` contract & rate limits (ADR-068) | Native per-route hooks and config                                 | Bypasses per-route Fastify metadata unless wrapped       |
| Deterministic React Query keys without strings     | Provided by `endpointQueryOptions(api.client, def, input)`        | Native (`trpc.<proc>.queryOptions`)                      |
| Migration cost                                     | Low (incremental widening of `PARITY_DOMAINS` + ratchet)          | High (rewrite 3 services, api-client, edge, OpenAPI)     |

## Recommendation

1. **Stay on Fastify + `defineEndpoint` + OpenAPI.** It already delivers the type-safety benefits of tRPC without sacrificing REST semantics, Problem Details, ADR-068 route contracts, or OpenAPI output.
2. **Guard all migrated domains in CI** by widening `PARITY_DOMAINS` in `tools/route-contract/src/route-contract.ts` beyond `["guests"]`.
3. **Make `registerEndpoint` the enforced default** via the `handRegisteredRoutes` shrinking ratchet in `scripts/check-ai-antipatterns.mjs` (excluding documented raw/transport exceptions: webhooks, MCP, SSE streams).
4. **Provide tRPC-like React Query ergonomics** with `endpointQueryOptions(api.client, def, input)` in `apps/hospitality/src/hooks/create-query-hook.ts` — zero new runtime dependencies.

## References

- `packages/types/src/endpoints/define.ts`
- `tools/route-contract/src/route-contract.ts`
- `docs/fixes/endpoint-definitions-pilot/retro.md`
- `docs/adr/ADR-068-every-route-declares-schema-auth-and-a-rate-limit.md`
- `apps/hospitality/src/hooks/create-query-hook.ts`
