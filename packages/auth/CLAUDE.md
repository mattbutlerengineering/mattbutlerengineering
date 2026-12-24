# @mbe/auth

Shared authentication package for React (frontend) and Fastify (backend). Uses standard OIDC/JWKS — not Auth0-specific SDKs — for provider portability.

## Reference

File map, `AuthProvider` and hook API tables, Fastify usage examples, the token verification flow and the `jose` mock example: [docs/reference.md](./docs/reference.md).

## React API

### Auth gate

`useAuthGate()` returns one `AuthGate` phase — `signing-out | loading | callback | error{error, onCallback} | signed-out{afterSignOut} | expired | ready` — from `useAuth()` facts plus `window.location`. It is the single owner of the gate ORDER (#6395: two app-local copies diverged and gen's sign-out hung on Loading); apps map phase → screen only. The order is table-tested against the pure `resolveAuthGate(facts, location)` in `auth-gate.test.ts`. A session expired `STALE_SESSION_MS` (24 h) or more is `signed-out{afterSignOut: false}` and `useAuthGate` removes the stored user via `clearSession()` (#7430); fresher expiry stays `expired`. A bare `/callback` (no OIDC params) is `signed-out{afterSignOut: true}` — that is where sign-out lands — never a wait.

`signinReturnTo()` is where a `/callback` route should navigate once `ready`: the returnTo carried through the OIDC state (recorded by `AuthProvider`, re-validated with `isSafeReturnTo` on read), or `"/"`.

The `user` object is typed as `AuthUser`: `{ id, email?, name?, picture?, emailVerified?, raw: JWTPayload }`. Renewal has exactly one owner: oidc-client-ts's `automaticSilentRenew` (library default, outside the React tree, polls the clock so it survives sleep/wake). `AuthProvider` requests `offline_access` so Auth0 issues a refresh token and the renew is a token-endpoint fetch rather than a CSP-blocked iframe, and revokes the refresh token on sign-out. `useAccessToken()` only reads state; a failed renew is surfaced via `refreshError` (typed `AccessTokenState`) so callers can prompt re-login.

#### Lifecycle semantics (react-oidc-context 3.3 / oidc-client-ts 3.5)

- **`isLoading`** is true only for initial user restore, redirect callbacks, and sign-out navigators. `useAuth()` masks sign-in navigators (`signinSilent`, `signinRedirect`, …) so a background refresh never unmounts the app; sign-out stays loading so the login gate never flashes before the end-session redirect.
- **`activeNavigator`** / **`isRefreshing`** (`activeNavigator === "signinSilent"`): drive in-flight UI with these, not `isLoading`.
- **Silent failures never reach `error`.** `isSilentAuthError` sources (`signinSilent` / `renewSilent` / `signoutSilent`) route to **`refreshError`** (also exposed by `useAccessToken()`), keeping `error` for interactive failures only.
- **`sessionExpired`** stays true from `accessTokenExpired` (or a restored expired token) until a new user loads; gate on it for a "session ended" state.
- **A bare `signIn()` on the callback path derives `returnTo: "/"`** so sign-in never loops back onto `/callback`.

## Fastify API

### Plugin Registration

The `authPlugin` is **permissive by default**: it populates `request.user` for valid tokens, rejects invalid tokens with 401, and passes through requests with no token. Use `requireAuth` or `optionalAuth` preHandlers to control per-route behavior.

### getAuthPluginOptionsFromEnv()

Reads `AUTH_AUTHORITY` and `AUTH_AUDIENCE` from env, throws if missing. Excludes `/health` and `/docs` by default.

### Authorization Guards

Route-level preHandlers that run **after** `requireAuth` (they assume `request.user` is set). All emit RFC 9457 Problem Details on denial.

#### requireOwnershipOrAdmin(resolveOwnerId, resolveCurrentId?, options?)

PreHandler factory admitting the resource **owner** OR any **admin**. Attaches `request.authorization = { isAdmin, isOwner }` so the handler can branch without re-deriving the decision.

- `resolveOwnerId(request)` → the owner's id, or `null` when the resource is absent.
- `resolveCurrentId(request)` → the caller's id in the same identity space. Defaults to `request.user.id` (JWT sub); override when the service keys ownership differently (e.g. a DB cuid or guest email).
- `options.denial` — how a denial is reported:
  - `"forbid"` (default) — `403` for a non-owner or null owner, `401` when the current identity is unresolvable. The resource is known to exist; the caller merely lacks access. **Every existing call site keeps this behavior.**
  - `"hide"` — `404` for **every** denial (non-owner, null owner, unresolvable identity). Existence-hiding: a deny is byte-for-byte indistinguishable from a genuine not-found, so unauthorized callers learn nothing about the resource. Used by the agent service's session routes, where confirming a session id exists is itself a leak.

#### requireAdmin

PreHandler admitting only platform admins (`hasPermission(user, "admin")`, read statelessly from the JWT); `403` otherwise. Use for admin-only collections instead of an inline `hasPermission` check inside the handler.

#### requireVenueAccess(membershipLookup, resolveVenueId)

PreHandler admitting platform admins OR members of the addressed venue (fine-grained membership queried server-side per request, so revocation is instant). See `authz.ts`.

### Test Auth Bypass

The auth bypass (`bypassTestMode`, sourced from `AUTH_BYPASS_IN_TESTS=true`) is **DEFAULT OFF**. Both check sites — the global `onRequest` hook and the `requireAuth` preHandler — use a positive opt-in gate: the bypass activates **only when `NODE_ENV === "test"`**. Production, staging, and an unset `NODE_ENV` all leave it OFF, so a deploy that forgets to set `NODE_ENV` can never mint the hardcoded admin identity (`auth0|user-123`) or skip JWT validation. Never set `AUTH_BYPASS_IN_TESTS` in production.

## Environment Variables

| Variable               | Required      | Description                                                                                                                                                           |
| ---------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_AUTHORITY`       | Yes (backend) | OIDC issuer URL (e.g., `https://your-tenant.auth0.com`)                                                                                                               |
| `AUTH_AUDIENCE`        | Yes (backend) | Expected JWT audience                                                                                                                                                 |
| `AUTH_BYPASS_IN_TESTS` | No            | When `true` **and** `NODE_ENV === "test"`, requests with `x-auth-bypass: true` skip JWT and receive a hardcoded admin identity. Default OFF; never set in production. |

Frontend config is passed via `AuthProvider` props (typically from build-time env vars).

## Testing Patterns

Mock `jose` via `vi.hoisted` + `vi.mock` for Fastify JWT tests, use `app.inject()` for protected routes, and mock `react-oidc-context` with a fake `AuthUser` for React hooks. Examples: [docs/reference.md § Testing Patterns](./docs/reference.md#testing-patterns).

## Commands

```bash
pnpm build        # Compile TypeScript
pnpm test         # Run tests
pnpm lint         # ESLint
pnpm typecheck    # Type check
```
