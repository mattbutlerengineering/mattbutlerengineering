# Hospitality App

React + Vite SPA for restaurant management. Port **3002**, path prefix `/hospitality`.

## Reference

Build-time and E2E env vars, page/route inventory, key components, user personas and known gaps: [docs/reference.md](./docs/reference.md). Read it before adding a page, route, env var or component.

## Auth

Uses `@mbe/auth` (Auth0 OIDC, callback `/hospitality/callback`). The gate order is owned by `useAuthGate()` in `@mbe/auth/react` (see `packages/auth/CLAUDE.md`); `App.tsx` only maps phase → screen: `signing-out` → `SignOutPage`, `loading` → `LoadingPage`, `callback` → `CallbackPage`, `error` → `AuthFailurePage`, `expired` → `SessionExpiredGate`, `signed-out` → `LoginGate` or lazy `ShowcaseLanding` (`showsShowcaseLanding()`: signed-out, app root, non-standalone host, not post-sign-out; deep links and `eat-sheet.com` keep `LoginGate`), `ready` → dashboard. Both signed-out screens keep `data-testid="login-prompt"` and one button named `"Sign In"` (`e2e/auth.spec.ts`, `e2e/auth.setup.ts`). `CallbackRedirect` navigates to `signinReturnTo()`. Silent refresh never unmounts the dashboard (`useAuth().isLoading` masks navigators); refresh failures show via `DashboardLayout`'s `refreshError` banner. Auth screens use rialto's `Handshake`.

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

Playwright with programmatic Auth0 login (`pnpm test:e2e`; requires `E2E_AUTH*` env vars). Use the `authPage` fixture from `e2e/fixtures.ts`. Example: [docs/reference.md § E2E Testing Example](./docs/reference.md#e2e-testing-example).

## Harness Engineering Context

Extended docs (`USER-FLOWS.md`, `ARCHITECTURE.md`, `IMPROVEMENT-BACKLOG.md`, `E2E-TEST-PLAN.md`, `CONVENTIONS.md`) and evaluation weights: [docs/reference.md § Extended Docs Index](./docs/reference.md#extended-docs-index).

### Critical Constraints for Agents

1. **Colors must use `var(--rialto-*)` tokens** (no hardcoded hex; dark-mode compatible). **Exception 1: Konva canvas fills** (`floor-plan/TableShape.tsx`) — resolve via `getComputedStyle(document.documentElement).getPropertyValue("--rialto-*")` and re-resolve on a `MutationObserver` watching `data-theme`; any fallback for empty resolution must be theme-keyed (light + dark) and drift-guarded against `packages/rialto/src/tokens/colors.css` (`TableShape.test.tsx`). **Exception 2: landing hero paper palette** (ADR-070) — `src/components/showcase/paper-night/night-palette.ts` is the only file under `paper-night/` allowed to hold hex (`src/paper-night-palette-scope.test.ts`).
2. **All UI elements must use Rialto components** — no raw `<button>`, `<input>`, `<select>` in pages.
3. **All API calls must use `@mbe/api-client`** with `getAccessToken` — never raw `fetch` with manual auth.
4. **SSE callbacks must use refs** — inline callbacks cause reconnection on every render.
5. **State must be immutable** — always spread/map/filter, never mutate.
6. **Imports need `.js` extension** — ES modules require explicit file extensions.
7. **Pages and styles follow ADR-046 to 050 and 086 to 089** ([page standard](../../docs/design/hospitality-page-standard.md)) — `PageHeader` + `PageBody`, actions in `aside`, rialto `Dialog` for overlays, tokens for every CSS scale. `pnpm lint:css` (CSS scales, ADR-090) and `src/pages/page-anatomy.test.ts` enforce it; fix a new failure, don't extend `src/design-consistency-allowlist.json`.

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
