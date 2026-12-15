# Hospitality App

React + Vite SPA for restaurant management. Port **3002**, path prefix `/hospitality`.

## Reference

Build-time and E2E env vars, page/route inventory, key components, user personas and known gaps: [docs/reference.md](./docs/reference.md). Read it before adding a page, route, env var or component.

## Auth

Uses `@mbe/auth` (Auth0 OIDC). The root `<App>` component gates all routes behind authentication — a signed-out visitor gets a sign-in screen, and its Sign In button redirects to Auth0 login. The OIDC callback route is `/hospitality/callback`.

The gate order is owned by `useAuthGate()` in `@mbe/auth/react` (see `packages/auth/CLAUDE.md`); `App.tsx` only maps its phase to a screen: `signing-out` → `SignOutPage`, `loading` → `LoadingPage`, `callback` → `CallbackPage`, `error` → `AuthFailurePage` (lane 1 on the callback path), `expired` → `SessionExpiredGate`, `signed-out` → `LoginGate` (`signedOut` after a sign-out round-trip lands on `/callback` with no OIDC params) or the showcase landing, `ready` → dashboard. `showsShowcaseLanding()` in `App.tsx` picks the lazy `ShowcaseLanding` (`src/components/showcase/`) only for a signed-out visitor at the app root on a non-standalone host who did not just sign out; deep links, the sign-out return and eat-sheet.com keep `LoginGate`. Both screens carry `data-testid="login-prompt"` and exactly one button named "Sign In", which `e2e/auth.spec.ts` and `e2e/auth.setup.ts` rely on. `CallbackRedirect` navigates to `signinReturnTo()`. A silent token refresh never unmounts the dashboard (`useAuth().isLoading` masks navigator calls); a failed refresh surfaces as the `DashboardLayout` banner via `refreshError`. `LoginGate`, `CallbackPage`, `SessionExpiredGate`, `AuthFailurePage`, and `SignOutPage` all use rialto's `Handshake` instrument for the in-flight state.

## Patterns

- All API calls go through `@mbe/api-client` (typed fetch + auth token injection)
- Uses Rialto components exclusively — `import { ... } from "@mattbutlerengineering/rialto"`
- CSS Modules for page-specific styles (`.module.css` files)
- `useReservationEvents` hook for real-time reservation updates
- Vite base path: `base: "/hospitality/"` in `vite.config.ts`

## Localization

Staff and guest UI ships in en-US, en-GB, es-MX and fr-CA ([ADR-028](../../docs/adr/ADR-028-rialto-localization-through-context.md), feature docs in [`docs/features/localization/`](../../docs/features/localization/)).

- **Catalogs:** `src/i18n/catalogs/<tag>.json` (i18next JSON, nested keys, `_one`/`_other` plural suffixes plus `_many` for es-MX/fr-CA per `Intl.PluralRules`, `{{name}}` placeholders). en-US is the source. es-MX and fr-CA must carry every key; en-GB holds only keys whose wording differs, because it falls back to en-US.
- **Parity check:** `pnpm check:i18n-catalogs` (repo root, `scripts/check-i18n-catalogs.mjs`) fails on a missing key, placeholder or plural form. Add every new en-US key with its es-MX and fr-CA values in the same PR.
- **Lint rule:** `mbe-local/no-literal-ui-strings` is an error across `src/**` (`LOCALIZED_FILES` in `eslint.config.js`). UI text goes through `useTranslation().t`; pure helpers called outside React use `defaultT` (`src/i18n/default-t.ts`).
- **Runtime:** `src/i18n/runtime.tsx` owns the dashboard locale (`localeRuntime`, persisted under `mbe-hospitality-locale`) and bridges it to rialto through `LocaleBridge`. Supported tags and the fallback rule live in `src/i18n/locales.ts`.
- **Guest surfaces** (booking widget, `book/:venueSlug`, `reservations/manage`) run their own locale inside `WidgetLocaleScope` (`src/components/booking-widget/`), independent of the dashboard. `ToastLocaleOverride` labels the root toast region in the guest locale while a guest scope is mounted.
- **Formatting:** dates, times, numbers and money go through `useVenueFormat` (`src/hooks/useVenueFormat.ts`). Currency and timezone always come from the venue; the locale only picks the format.
- **Persisted text stays en-US.** Anything written to a record (e.g. the cancellation audit note in `hooks/useCancellationQuote.ts`) is a record, not UI copy.
- **E2E:** `e2e/locale-sweep.spec.ts` walks the public and Auth0-gated routes in en-GB, es-MX and fr-CA, and fails on leftover en-US text or clipping that isn't marked `data-truncate`.

## E2E Testing

Uses Playwright with programmatic Auth0 login (Resource Owner Password Grant). No browser login flow needed.

```bash
pnpm test:e2e     # Requires E2E_AUTH* env vars (see .env.example)
```

**Writing authenticated tests**: use the `authPage` fixture from `e2e/fixtures.ts`:

```typescript
import { test, expect } from "./fixtures.js";

test("page loads authenticated", async ({ authPage }) => {
  await authPage.goto("/reservations");
  await expect(authPage.getByTestId("dashboard-layout")).toBeVisible();
});
```

## Harness Engineering Context

Extended documentation for AI agents working on this app:

| Document                                                     | Purpose                                                                    |
| ------------------------------------------------------------ | -------------------------------------------------------------------------- |
| [`docs/USER-FLOWS.md`](docs/USER-FLOWS.md)                   | 10 critical user flows with acceptance criteria and "done" definitions     |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)               | Data flow, API surface, SSE patterns, component architecture               |
| [`docs/IMPROVEMENT-BACKLOG.md`](docs/IMPROVEMENT-BACKLOG.md) | Prioritized feature gaps (P0-P3) with implementation hints                 |
| [`docs/E2E-TEST-PLAN.md`](docs/E2E-TEST-PLAN.md)             | 12 Playwright test specs + smoke tests for CI                              |
| [`docs/CONVENTIONS.md`](docs/CONVENTIONS.md)                 | 10 code patterns extracted from codebase — copy-paste templates for agents |

### Critical Constraints for Agents

1. **All colors must use `var(--rialto-*)` tokens** — no hardcoded hex colors. The app is fully dark-mode compatible. **Exception: Konva canvas fills** (`floor-plan/TableShape.tsx`) — canvas `fillStyle`/`stroke` need a literal color string and can't resolve `var(--rialto-*)`. Resolve the token at render time via `getComputedStyle(document.documentElement).getPropertyValue("--rialto-*")` instead of mirroring a hex, so the color tracks whichever theme (`data-theme`) is active; re-resolve on a `MutationObserver` watching `data-theme` so runtime theme switches repaint without a reload. Only fall back to a hardcoded hex when the custom property resolves empty (unloaded stylesheet, non-browser test env) — and keep any such fallback theme-keyed (light + dark) and covered by a drift-guard test that reads `packages/rialto/src/tokens/colors.css` directly (see `TableShape.test.tsx`), so a token change that isn't mirrored fails a test instead of silently going stale. **Second exception: the landing hero's paper palette** (ADR-070). `src/components/showcase/paper-night/night-palette.ts` holds literal day/night colour pairs the clock mixes for a continuous dusk; it is the only file under `paper-night/` that may hold a hex (`src/paper-night-palette-scope.test.ts`). Captions, buttons and the rest of the page stay on tokens.
2. **All UI elements must use Rialto components** — no raw `<button>`, `<input>`, `<select>` in pages.
3. **All API calls must use `@mbe/api-client`** with `getAccessToken` — never raw `fetch` with manual auth.
4. **SSE callbacks must use refs** — inline callbacks cause reconnection on every render.
5. **State must be immutable** — always spread/map/filter, never mutate.
6. **Imports need `.js` extension** — ES modules require explicit file extensions.
7. **Pages and styles follow ADR-046 to 050** — `PageHeader` + `PageBody`, actions in `aside`, rialto `Dialog` for overlays, tokens for every CSS scale. `src/style-scales.test.ts` and `src/pages/page-anatomy.test.ts` enforce it; fix a new failure, don't extend `src/design-consistency-allowlist.json`.

### Evaluation Criteria

When implementing features, evaluate against (from `docs/USER-FLOWS.md`):

| Criterion        | Weight | What to Check                                   |
| ---------------- | ------ | ----------------------------------------------- |
| Functionality    | 30%    | Flow completes end-to-end without errors        |
| Data Consistency | 25%    | State correct across pages, SSE, and API        |
| Error Recovery   | 20%    | Failures handled gracefully with retry          |
| Accessibility    | 15%    | Keyboard-only completion, screen reader support |
| Mobile UX        | 10%    | Works on 375px width                            |

## Commands

```bash
pnpm dev          # Dev server on :3002
pnpm build        # Production build (needs VITE_* env vars)
pnpm lint         # ESLint
pnpm typecheck    # TypeScript
pnpm test:e2e     # Playwright E2E tests (needs E2E_AUTH* env vars)
```

## Subresource Integrity (#12105)

`scripts/vite-plugin-sri.mjs` (shared by hospitality, marketing, rialto-web and gen) writes `integrity="sha384-…"` + `crossorigin` on every same-origin built `<script>`, stylesheet and modulepreload tag, after all other plugins finish. Exclusions: Google Fonts stylesheet (dynamic CSS per user agent, no SRI possible), dynamic `import()` chunks (fetched by JS, not HTML; known gap), `apps/shell` (no built HTML). Cloudflare minify / Rocket Loader would change bytes and break hashes; Workers static assets serve them unchanged.
