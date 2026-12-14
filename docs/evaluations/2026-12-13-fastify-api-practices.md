# Fastify services and API design audit — December 2026

Evaluation for #12076 (split of #12027 steps 1-2, tracker #12009). It audits how `services/users`, `services/reservations`, `services/agent` and `packages/service-bootstrap` use Fastify, checks that against primary sources, and says which per-route properties one route-enumeration source can assert. It changes no code, config or ADR.

Out of scope, so not repeated here: `scripts/check-rate-limit-bindings.mjs` (it covers only the edge Worker's `[[ratelimits]]` bindings, not these services), the three `contract.test.ts` files, and the `mbe-local/require-rfc-7807-errors` rule itself (read for what it can and cannot see, below).

Method: `origin/main` at `94a6f10fa`, read 2026-12-13. Every number has the command that produced it, run from the repo root, and was re-run after the document was written (see Re-run). Web sources were fetched on the same day (HTTP 200) and each claim checked against the fetched text. A claim I could not check is marked **not verified**. The runtime route counts come from a throwaway vitest file, given in the appendix, that builds each real `buildApp()` with the database and JWT library mocked, as the services' own contract tests do. Nothing in it is committed.

## Versions

| Item                                                | Value                                                                                                                                                                          | Command                                                                                                                                               |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fastify` (pnpm catalog range)                      | `^5.12.8`                                                                                                                                                                      | `grep -n "fastify" pnpm-workspace.yaml`                                                                                                               |
| Fastify installed                                   | 5.12.8                                                                                                                                                                         | `node -e 'console.log(require(require.resolve("fastify/package.json",{paths:["packages/service-bootstrap"]})).version)'`                              |
| Plugin ranges in `@mbe/service-bootstrap`           | `@fastify/cors ^11.4.3`, `@fastify/rate-limit ^11.3.0`, `@fastify/swagger ^9.9.5`, `@fastify/swagger-ui ^6.1.5`, `@scalar/fastify-api-reference ^1.87.0`, `ajv-formats ^3.0.1` | `grep -nE '"(@fastify/(cors\|rate-limit\|swagger\|swagger-ui)\|@scalar/fastify-api-reference\|ajv-formats)"' packages/service-bootstrap/package.json` |
| `@fastify/rate-limit`, `@fastify/swagger` installed | 11.3.0, 9.9.5                                                                                                                                                                  | same `node -e`, with the package name changed                                                                                                         |
| Latest Fastify docs version at fetch time           | v5.12.9                                                                                                                                                                        | fetched page `https://fastify.dev/docs/latest/Reference/Hooks/`, header shows "latest (v5.12.9)"                                                      |
| Services that call `createServiceApp`               | 3                                                                                                                                                                              | `grep -l "createServiceApp(" services/users/src/app.ts services/reservations/src/app.ts services/agent/src/app.ts \| wc -l`                           |

## Audit: current practice

"Route" means one method plus URL registered after `createServiceApp` returns, `HEAD` excluded. Routes `createServiceApp` itself registers (`/docs`, `/reference`, health, `/ready`) are not counted: the `onRoute` hook is added after that call. Counts come from the appendix script, run per service.

| Practice                                                          | users | reservations | agent | Command                                                                                                                                                                                                                           |
| ----------------------------------------------------------------- | ----- | ------------ | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Routes registered                                                 | 7     | 163          | 31    | appendix, `routes`                                                                                                                                                                                                                |
| Routes with any `body`, `querystring` or `params` schema          | 6     | 147          | 7     | appendix, `anySchema`                                                                                                                                                                                                             |
| Routes with a `body` schema                                       | 3     | 61           | 2     | appendix, `body`                                                                                                                                                                                                                  |
| Routes with a `querystring` schema                                | 1     | 53           | 1     | appendix, `querystring`                                                                                                                                                                                                           |
| Routes with a `params` schema                                     | 3     | 101          | 4     | appendix, `params`                                                                                                                                                                                                                |
| Routes with a route-level `requireAuth` hook                      | 7     | 132          | 25    | appendix, `requireAuthHook`                                                                                                                                                                                                       |
| Routes whose handler is wrapped by `venueScoped`                  | 0     | 139          | 0     | appendix, `venueScoped` (the wrapper carries a `Symbol.for("mbe.reservations.venueScope")` descriptor)                                                                                                                            |
| Routes with `requireAuth` or `venueScoped`                        | 7     | 157          | 25    | appendix, `authEither`                                                                                                                                                                                                            |
| Routes with neither                                               | 0     | 6            | 6     | appendix, `noAuth` (all 12 are explained below)                                                                                                                                                                                   |
| Routes with an explicit `config.rateLimit`                        | 1     | 18           | 2     | appendix, `configRateLimit`                                                                                                                                                                                                       |
| Routes with `config.rateLimit: false`                             | 0     | 0            | 0     | appendix, `configRateLimitFalse`                                                                                                                                                                                                  |
| Routes with a hand-written limiter hook and no `config.rateLimit` | 0     | 15           | 12    | appendix, `handRolledLimiterHook` (a hook whose function name matches `/limit\|ceiling/i`)                                                                                                                                        |
| `POST`/`PUT`/`PATCH` routes without a `body` schema               | 0     | 20           | 16    | appendix, `postPutPatchNoBodySchema`                                                                                                                                                                                              |
| Of those, handler source reads `request.body`                     | 0     | 1            | 13    | appendix, `readsBodyNoSchema` (a source match; a `venueScoped` wrapper hides the inner handler, so reservations can undercount; see the next section)                                                                             |
| Files that use `registerEndpoint` (contract-derived schemas)      | 0     | 28           | 0     | `grep -rl "registerEndpoint(" services --include=*.ts --exclude=*.test.ts --exclude-dir=node_modules --exclude-dir=generated \| wc -l`                                                                                            |
| `security: [` entries in hand-written route schemas               | 2     | 59           | 0     | `rg -c "security: \[" services --glob '*.ts' --glob '!*.test.ts' --glob '!generated/**' --glob '!node_modules/**'` (per file, summed per service)                                                                                 |
| Error-status sends with an empty body (`.code(4xx\|5xx).send()`)  | 0     | 0            | 10    | `rg -c --pcre2 "\.(code\|status)\((4\|5)\d\d\)\s*\.send\(\)" services packages/service-bootstrap/src -g '*.ts' -g '!*.test.ts' -g '!generated/**'`                                                                                |
| `eslint-disable` of the RFC 7807 rule                             | 0     | 0            | 0     | `grep -rnE "eslint-disable.*require-rfc-7807-errors" services packages/service-bootstrap/src --include=*.ts --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=generated` (one hit, in service-bootstrap, counted below) |

### Error responses that are not RFC 7807

Twelve sites answer an error status without a Problem Details body. None is caught by the lint rule, and none is a bug I can show:

- 10 empty-body 404/400-class replies in `services/agent/src/routes/chat-conversations.ts` (the command above). Whether the empty body is a deliberate existence-hiding choice is **not verified**; the file's own comment says only that the route answers 404 when the venue is not readable.
- 1 HTML 401 page in `services/reservations/src/routes/confirm-attendance.ts` (the confirm-attendance link opens in a browser). Output is `invalidHtml`, not JSON.
- 1 default-shaped 404 in `packages/service-bootstrap/src/create-service-app.ts`, under an `eslint-disable-next-line` whose comment says it mirrors Fastify's default body on purpose.

What the rule can see: `packages/config/eslint/local-rules.js` reports only a call chain `.code(N)` or `.status(N)` with a numeric literal `N >= 400`, then `.send(...)` or `.json(...)` with an object literal that has no spread and lacks one of `type`, `title`, `status`, `detail`. So it cannot see an empty `.send()`, a variable status, a payload built by a helper, or `reply.send` after `reply.status(...)` on its own line. `rg -c "\.(code|status)\([a-zA-Z_.]+\)\s*\.send\(" services ...` (add `--glob '!**/test/**'`) finds sends with a non-literal status in 9 places across 7 reservation files (`modify-reservation.ts` 2, `venue-scope.ts` 2, and five files with 1, one of them the RLS sweep fixtures); I did not read each, so whether they are Problem Details is **not verified**. The rest of the 500-class path is the shared `error-handler.ts`, which `packages/service-bootstrap/CLAUDE.md` says maps thrown errors to RFC 7807; I did not exercise it.

### Handlers that read `request.body` without validation

The appendix flags 14 routes (1 in reservations, 13 in agent) that have no Fastify `body` schema and whose handler source reads `request.body`. I read each. In this repo "validated" means a Fastify JSON Schema or a Zod `safeParse` of the body in the handler:

| Routes                                                                                                                                                                              | How the body is checked                                                                                                                                                   | Command                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 11 agent routes: `/v1/webhooks/remediation`, `/api/gen/agent/undo`, `/api/gen/specs`, `/api/gen/feedback`, `ui`, `agent`, `onboarding`, `form-fill`, and 3 chat-conversation writes | Zod `safeParse(request.body)` in the handler or in `createGenRoute` (`gen-route-factory.ts`); the `form-fill` read at `gen-form-fill.ts` is a cast after that parse       | `rg -n "safeParse\((request\|req)\.body" services/agent/src --glob '*.ts' --glob '!*.test.ts'` (9 sites, covering the 11 routes since the factory serves four) |
| `POST /api/v1/stripe/webhook` (reservations)                                                                                                                                        | Signature-verified raw body; the route fails closed without a signing secret per `services/reservations/CLAUDE.md`                                                        | appendix list                                                                                                                                                  |
| `POST /api/gen/floor-plan-import` (agent)                                                                                                                                           | Raw bytes with a `bodyLimit`, auth and a feature flag before parse; the media type is passed to the importer. Whether the importer verifies the bytes is **not verified** | `grep -n "request.body as Buffer" services/agent/src/routes/floor-plan-import-route.ts`                                                                        |
| `POST /api/gen/mcp` (agent)                                                                                                                                                         | Handed to the MCP SDK transport after token and origin checks. Whether the SDK validates the JSON-RPC envelope is **not verified**                                        | `grep -n "request.body" services/agent/src/routes/mcp.ts`                                                                                                      |

Result: zero handlers read a body with no check at all, 11 rely on Zod in the handler instead of a Fastify schema, and 2 delegate to a parser I did not read. That is a design choice, not a defect; it matters because it means "has a `body` schema" under-counts validation in `services/agent` (2 of 18 body routes) while the agent's validation is real.

Of the 20 reservations `POST`/`PUT`/`PATCH` routes with no `body` schema, 19 take no body that the handler uses (path-addressed actions such as `/waitlist/:id/seat`, `/deposits/:id/capture`) or are the `event-requests` POSTs whose handler runs `safeParse` (`public-event-requests.ts`, `event-requests.ts`). I read the grep output for `guests.ts`, `waitlist.ts`, `deposits.ts` and `event-requests.ts` and the files for `manage-invite`, `confirm-attendance` and `public-proposals`; I did not read the remaining routes individually, so this is **partly verified**.

### Routes with neither `requireAuth` nor `venueScoped`

All 12 were read and each has a stated reason. No route found without a control it is documented to have.

| Service      | Routes                                                                                                 | Reason, and where I read it                                                                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| reservations | 5 token-addressed `/public/v1/*` routes (invites, proposals, unsubscribe), each with an explicit limit | Public by design: `services/reservations/CLAUDE.md` "Auth Flow" lists `/public/v1/*` as unauthenticated. The route addresses a record by token.                                               |
| reservations | `POST /api/v1/stripe/webhook`                                                                          | Signature-verified, listed as unauthenticated in the same section. No `config.rateLimit`; it inherits the global 100/min.                                                                     |
| agent        | `POST /v1/webhooks/github`, `POST /v1/webhooks/remediation`                                            | A plugin-level `addHook("preHandler", createVerifiedBodyPreHandler(...))` verifies a signature; read in `webhooks.ts` and `remediation.ts`. Each has an explicit limit (20 and 5 per minute). |
| agent        | `GET /api/gen/specs/:id`                                                                               | Commented `PUBLIC — no auth required for permalink viewing` in `gen-specs.ts`.                                                                                                                |
| agent        | `POST`, `GET`, `DELETE /api/gen/mcp`                                                                   | `POST` checks origin, a personal-access-token shape and per-token and per-IP limits inside the handler (`mcp.ts`); `GET` and `DELETE` answer 405.                                             |

So the "no `requireAuth`" count (12) is not a defect count, and an enforcement check cannot just assert "every route has `requireAuth`": it needs an allow-list with a reason per route, as `UNSCOPED_ROUTES` in `services/reservations/src/routes/venue-scope-coverage.test.ts` already does for venue scope.

## One route-enumeration source: the `onRoute` hook

Two sources already enumerate routes:

- `services/reservations/src/routes/rls-route-sweep.fixtures.ts` (2571 lines) and `rls-route-sweep.fixtures-public.ts` (957 lines) list reservations routes by hand, one fixture per route, and `venue-scope-coverage.test.ts` fails when a route has no fixture. Hand-written, reservations only, and its fixtures record what a request should do, not what the route declares.
- `venueScopes` in `services/reservations/src/app.ts`: an `onRoute` hook that records each route's `venueScoped` descriptor. Reservations only, and it records one property.

The source I recommend for the next issue is Fastify's own **`onRoute` application hook**. The Fastify docs say it is triggered when a new route is registered, receives a `routeOptions` object (with `method`, `schema`, `url`) and is encapsulated, and that a hook must be registered before the event or the event is lost. From one `routeOptions` object per route:

| Property                   | Assertable from `onRoute`?                                                 | How                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema (body/query/params) | **Yes**                                                                    | `routeOptions.schema.body`, `.querystring`, `.params`. Measured above. Caveat: Zod-in-handler validation (agent) is invisible, so the check needs an allow-list or must accept a marker.                                                                                                                                                                                                                                        |
| Auth                       | **Yes for route-level hooks and `venueScoped`; no for plugin-level hooks** | A route-level `requireAuth` in `onRequest`/`preValidation`/`preHandler`, or the `venueScoped` descriptor. A hook added with `fastify.addHook` inside a plugin (the signed webhooks) is not in the route's own options, and the MCP route authenticates inside its handler. 12 routes need an allow-list entry.                                                                                                                  |
| Rate limit                 | **Partly**                                                                 | `config.rateLimit` is visible (21 routes) as is a hand-written limiter hook by name (27). A limiter called inside a handler (`createRateLimit` in `mcp.ts`) is not. The global limiter is registered with `fastify.register(rateLimit, { max: 100, ... })`, so every route inherits it unless it sets `rateLimit: false` (0 do). What is checkable is "no route opts out" and "these classes of route carry an explicit limit". |

`@fastify/rate-limit` itself reads routes through an `onRoute` hook (`node_modules/.pnpm/@fastify+rate-limit@11.3.0/node_modules/@fastify/rate-limit/index.js:172`); whether `@fastify/swagger` does is **not verified**. The hook must be installed before the first route plugin registers; `createServiceApp` registers its own routes first, so a check should wrap `createServiceApp` (as the appendix does) or have it accept a hook, and then exclude the bootstrap routes by measuring a bare bootstrap app, as `venue-scope-coverage.test.ts` does.

## Research: practices, tool chosen, options rejected

Source URLs are the ones fetched on 2026-12-13 (HTTP 200).

| Question                                               | Chosen                                                                                                                                                                                                                            | Rejected, and why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Source                                                                                                                               |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| How to check "schema, auth, limit per route"           | A route-contract test over an `onRoute` collector: build the real app in vitest, collect `routeOptions`, assert against an allow-list. It runs in the ordinary `test` job, with no database, like `venue-scope-coverage.test.ts`. | Not rejected; this is the recommendation. The hook is documented as the supported way to observe every route registration.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | https://fastify.dev/docs/latest/Reference/Hooks/ (section `onRoute`)                                                                 |
| A lint rule for the same                               | Keep the existing lint rule for what is lexically visible (RFC 7807 shape).                                                                                                                                                       | A lint rule for schema, auth and limit: ESLint sees one file's syntax, but the properties live in the composed app. Auth in a plugin-level hook, a `venueScoped` wrapper, a shared route factory (`createGenRoute`) and `registerEndpoint` are all invisible to a per-file AST pass; the existing rule already misses variable statuses and helper-built payloads (see above).                                                                                                                                                                                                                                                                                                                                         | `packages/config/eslint/local-rules.js` (read); no web source needed                                                                 |
| Spectral on the OpenAPI document                       | Not chosen.                                                                                                                                                                                                                       | Viable only through a generated spec: no `openapi*.json` is tracked (`git ls-files "*openapi*"` lists only a reservations `guests-openapi.test.ts` and its snapshot), so a spectral job would first run `pnpm build:openapi` for each service (that script exists; I did not run it, **not verified** to work with no database). The spec also lacks the facts: `security` is hand-written in 61 of 163+7+31 route definitions (above), the global limiter is not in the spec, and a Zod body check is not in it. Spectral lints "a JSON or YAML document against a ruleset", so it would measure documentation, not behaviour. It is a fit for style rules (naming, descriptions), which this issue does not ask for. | https://github.com/stoplightio/spectral (README: "Validate and lint OpenAPI v2, v3.0, v3.1 & v3.2"; "needs a ruleset to lint files") |
| Declare auth in the route schema so swagger reports it | Keep as is; revisit only if spec consumers need it.                                                                                                                                                                               | Making `schema.security` the source of truth: `@fastify/swagger` documents a per-route `security: [{ apiKey: [] }]` entry in the route schema, but it is documentation, not enforcement, and drifts from the real hook.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | https://github.com/fastify/fastify-swagger (README)                                                                                  |
| Per-route rate limits                                  | `config: { rateLimit: {...} }` on the route, or `rateLimit: false` to opt out, as the plugin documents; hand-written `createRateLimit` where the key is known only per request (`mcp.ts`).                                        | A second global limiter or a gateway limit for these services: the edge limits are the Worker's (covered by `check-rate-limit-bindings.mjs`, out of scope), and `config.rateLimit` is the documented per-route mechanism. The route-level-replaces-global and one-limiter-per-request traps are already in `.claude/rules/gotchas-fastify.md`; not repeated.                                                                                                                                                                                                                                                                                                                                                           | https://github.com/fastify/fastify-rate-limit (README: `global`, `config: { rateLimit }`, `rateLimit: false` examples)               |
| Error body                                             | RFC 7807 Problem Details through `createProblemDetails` (ADR-008 per `services/agent/CLAUDE.md`).                                                                                                                                 | Staying on 7807: RFC 9457 obsoletes RFC 7807 and the media type is still `application/problem+json`. Whether the repo's responses send that media type was **not verified**; only the body shape was read.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | https://www.rfc-editor.org/rfc/rfc9457.html (fetched; the `application/problem+json` media type appears in the text)                 |

I did not fetch the Fastify Routes or Validation pages beyond a 200 check, so I rely on them only for the existence of those pages; no claim above cites them.

## Findings, ranked by venue impact

Impact means what a host, manager or guest would feel.

| Rank | Finding                                                                                                                                                                                                                                                   | Venue impact                                                                                                                                                                   |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| F1   | **Reservations has per-route facts only for venue scope.** Auth and limits per route are unchecked by any test: 163 routes, 132 with `requireAuth`, 139 with `venueScoped`, 18 with a `config.rateLimit`, nothing asserting a new route gets any of them. | Highest of this list, because reservations is the booking path. I found no route lacking its documented control, so this is a guard against a future one, not a present fault. |
| F2   | **Agent validates with Zod in handlers, so a schema-count check would fail routes that are fine.** 2 of 18 body routes have a Fastify schema.                                                                                                             | Low for venues; it decides how the enforcement sibling is written (it must accept a Zod marker or an allow-list).                                                              |
| F3   | **12 error sites are not Problem Details** and the lint rule cannot see them (10 empty bodies, 1 HTML page, 1 mirrored default).                                                                                                                          | Low. A client that parses a 404 body gets nothing from the chat-conversation routes; the guest-facing HTML 401 is intended.                                                    |
| F4   | **OpenAPI documents drift.** `security` is hand-written in 61 route schemas; no spec is tracked.                                                                                                                                                          | Low; affects API consumers and the Scalar page, not service.                                                                                                                   |

Input for the enforcement sibling: use the `onRoute` collector (one source for schema, auth and limit), allow-list the 12 no-`requireAuth` routes with a reason each, accept Zod-in-handler for body validation by allow-list, and keep it in the ordinary `test` job. No issue is filed by this document.

## Re-run

Every command in the audit tables was re-run after this document was written and matched the numbers shown. `pnpm repo-audit` result is recorded in the PR body.

## Appendix: the route-collector script

Save as `src/route-audit.scratch.test.ts` in each of `services/users`, `services/reservations` and `services/agent` (identical in all three), run with `AUDIT_SVC=<name> pnpm --dir services/<name> exec vitest run src/route-audit.scratch.test.ts`, then summarise `/tmp/route-audit-<name>.json` with the second script. Delete the scratch test afterwards; it is not committed.

```ts
import { it, vi } from "vitest";
import { writeFileSync } from "node:fs";

const collected: Record<string, unknown>[] = [];

vi.mock("@mbe/service-bootstrap", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mbe/service-bootstrap")>();
  return {
    ...actual,
    createServiceApp: async (...args: Parameters<typeof actual.createServiceApp>) => {
      const app = await actual.createServiceApp(...args);
      app.addHook("onRoute", (route) => {
        const names = (v: unknown): string[] =>
          (Array.isArray(v) ? v : v ? [v] : []).map((f) => (f as { name?: string }).name ?? "?");
        const schema = (route.schema ?? {}) as Record<string, unknown>;
        const cfg = (route.config ?? {}) as Record<string, unknown>;
        const src = String(route.handler);
        const methods = Array.isArray(route.method) ? route.method : [route.method];
        for (const method of methods) {
          if (method === "HEAD") continue;
          const url =
            route.url.length > 1 && route.url.endsWith("/") ? route.url.slice(0, -1) : route.url;
          collected.push({
            key: `${method} ${url}`,
            schemaKeys: ["body", "querystring", "params", "headers"].filter((k) => k in schema),
            hooks: [
              ...names(route.onRequest),
              ...names(route.preValidation),
              ...names(route.preHandler),
            ],
            rateLimit: "rateLimit" in cfg ? JSON.stringify(cfg.rateLimit) : null,
            scope: Boolean(
              (route.handler as unknown as Record<symbol, unknown>)[
                Symbol.for("mbe.reservations.venueScope")
              ]
            ),
            readsBody: /\b(request|req)\.body\b|\bbody\b\s*[,}]?\s*=\s*(request|req)/.test(src),
          });
        }
      });
      return app;
    },
  };
});

vi.mock("./services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});
vi.mock("jose", () => ({ createRemoteJWKSet: vi.fn(() => "mock-jwks"), jwtVerify: vi.fn() }));

it("collect", async () => {
  process.env.AUTH_AUTHORITY = "https://test.auth0.com";
  process.env.AUTH_AUDIENCE = "https://api.example.com";
  const { buildApp } = await import("./app.js");
  const app = await buildApp({ logger: false });
  await app.ready();
  writeFileSync(
    `/tmp/route-audit-${process.env.AUDIT_SVC}.json`,
    JSON.stringify(collected, null, 1)
  );
  await app.close();
});
```

Summary, run as `node /tmp/route-audit-summary.mjs`:

```js
import { readFileSync } from "node:fs";
for (const svc of ["users", "reservations", "agent"]) {
  const r = JSON.parse(readFileSync(`/tmp/route-audit-${svc}.json`, "utf8"));
  const has = (x, k) => x.schemaKeys.includes(k);
  const auth = (x) => x.hooks.includes("requireAuth") || x.scope;
  const handRolled = (x) => x.hooks.some((h) => /limit|ceiling/i.test(h));
  console.log(
    JSON.stringify({
      svc,
      routes: r.length,
      anySchema: r.filter((x) => x.schemaKeys.length > 0).length,
      body: r.filter((x) => has(x, "body")).length,
      querystring: r.filter((x) => has(x, "querystring")).length,
      params: r.filter((x) => has(x, "params")).length,
      requireAuthHook: r.filter((x) => x.hooks.includes("requireAuth")).length,
      venueScoped: r.filter((x) => x.scope).length,
      authEither: r.filter(auth).length,
      noAuth: r.filter((x) => !auth(x)).length,
      configRateLimit: r.filter((x) => x.rateLimit !== null && x.rateLimit !== "false").length,
      configRateLimitFalse: r.filter((x) => x.rateLimit === "false").length,
      handRolledLimiterHook: r.filter((x) => handRolled(x) && x.rateLimit === null).length,
      postPutPatchNoBodySchema: r.filter(
        (x) => ["POST", "PUT", "PATCH"].includes(x.key.split(" ")[0]) && !has(x, "body")
      ).length,
      readsBodyNoSchema: r.filter((x) => x.readsBody && !has(x, "body")).length,
    })
  );
}
```
