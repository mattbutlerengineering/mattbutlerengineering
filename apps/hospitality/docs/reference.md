# Hospitality App Reference

Reference material moved out of [`../CLAUDE.md`](../CLAUDE.md), which keeps the rules an agent follows on every edit.

## Environment Variables

Build-time env vars (set in CI and `.env`):

- `VITE_AUTH_AUTHORITY` — Auth0 domain
- `VITE_AUTH_CLIENT_ID` — Auth0 client ID (separate from API client)
- `VITE_AUTH_AUDIENCE` — `https://api.mattbutlerengineering.com`
- `VITE_AUTH_REDIRECT_URI` — `https://mattbutlerengineering.com/hospitality/callback`
- `VITE_API_URL` — `https://mattbutlerengineering.com`

**E2E env vars** (separate from VITE\_\* build vars):

- `E2E_AUTH0_DOMAIN` — Auth0 tenant domain
- `E2E_AUTH0_CLIENT_ID` — Auth0 client ID (must have Password grant enabled)
- `E2E_AUTH0_AUDIENCE` — API audience identifier
- `E2E_AUTH_EMAIL` — Test user email (no MFA)
- `E2E_AUTH_PASSWORD` — Test user password

## Pages

| Page                  | Route                      | Description                                                 |
| --------------------- | -------------------------- | ----------------------------------------------------------- |
| HomePage              | `/`                        | Dashboard landing; `NeonSign` header instrument             |
| TimelinePage          | `/timeline`                | Reservation timeline view (largest page, ~18KB)             |
| ReservationsPage      | `/reservations`            | Reservation list/management                                 |
| GuestsPage            | `/guests`                  | Guest directory                                             |
| HostStandPage         | `/host`                    | Read-only service view: live floor plan, waitlist, arrivals |
| FloorPlansPage        | `/floor-plans`             | Floor plan list                                             |
| FloorPlanEditorPage   | `/floor-plans/:id`         | Interactive floor plan editor                               |
| MenusPage             | `/menus`, `/menus/:menuId` | Menu list; menu editor (sections, dishes, sold-out toggle)  |
| BookingWidgetDemoPage | `/booking-widget`          | Embeddable booking widget preview                           |
| VenueOnboardingPage   | `/onboarding`              | Multi-step venue setup wizard                               |
| AvailabilityHubPage   | `/availability`            | Availability rules; `/availability/map`, `/setup` redirect  |
| ProfilePage           | `/profile`                 | User profile                                                |
| SettingsPage          | `/settings`                | App settings                                                |
| TerminologyPage       | `/terminology`             | What the app's venue terms mean, from the glossary modules  |
| AdminPage             | `/admin`                   | Admin panel                                                 |

## Key Components

- `DashboardLayout` — Shell with sidebar nav (`GlobalNav` from Rialto)
- `showcase/` — The signed-out landing at the app root ("One night of service"): nine scenes driven by `service-night.ts`, every string from the `showcase.*` catalog keys. Lazy-loaded from `App.tsx`, with its own size-limit entry; `vite.manualChunks.ts` keeps `Hero`, `SilkFlow` and `Letterboard` out of the eager `rialto-vendor` chunk
- `venue-onboarding/` — 6-step wizard: WelcomeStep → LocationTimeStep → QuickSetupHoursStep → SettingsStep → FloorPlanStep → LaunchStep
- `booking-widget/` — Embeddable reservation widget components
- `floor-plan/` — Interactive drag-and-drop floor plan editor
- `timeline/` — Time-grid reservation visualization
- `crm/GuestLookup` — The guest-name field that is also a typeahead over returning guests (combobox → portaled listbox, name or phone, 2+ chars, 300 ms debounce via `hooks/useGuestLookup`); used by the New Reservation dialog, the walk-in dialog and the waitlist. A pick links the booking (`guestId`); no pick keeps today's payload
- `crm/GuestHistoryStrip` — What the Host sees once a returning guest is picked (linked) or recognised: segment, visits, no-shows with risk, dietary tags with allergies flagged, and a Clear button
- `TableStatusBadge` — Status indicator (AVAILABLE/OCCUPIED/DIRTY/READY)

## Harness Engineering Context

### User Personas

| Persona                | Primary Pages                               | Key Constraint                          |
| ---------------------- | ------------------------------------------- | --------------------------------------- |
| **Restaurant Manager** | Dashboard, Timeline, Reservations, Settings | Needs multi-venue support               |
| **Host / Hostess**     | Timeline, Guests                            | Needs fast walk-in creation (<5 clicks) |
| **Admin**              | Admin panel                                 | View-only currently (no user actions)   |

### Known Gaps (see backlog for full list)

- **P0:** `ErrorRetryBanner` retry is wired on 12 pages (AdminPage, BookingWidgetDemoPage, BriefingPage, FloorPlanEditorPage, FloorPlansPage, GuestsPage, HomePage, ProfilePage, ReservationsPage, SettingsPage, TimelinePage, WaitlistPage) — no per-request timeout or staleness warning yet (see `docs/IMPROVEMENT-BACKLOG.md` P0 #1)
- **P0:** Timeline unusable on mobile (grid + sidebar = no room)
- **P0:** Cross-page data divergence (no SSE on ReservationsPage)
- **P1:** Multi-venue filtering inconsistent (some pages have it, some don't)
- **P1:** Guest edit flow disabled

## E2E Testing Example

Uses Playwright with programmatic Auth0 login (Resource Owner Password Grant). No browser login flow needed.

Use the `authPage` fixture from `e2e/fixtures.ts`:

```typescript
import { test, expect } from "./fixtures.js";

test("page loads authenticated", async ({ authPage }) => {
  await authPage.goto("/reservations");
  await expect(authPage.getByTestId("dashboard-layout")).toBeVisible();
});
```

## Extended Docs Index

| Document                                           | Purpose                                                                    |
| -------------------------------------------------- | -------------------------------------------------------------------------- |
| [`USER-FLOWS.md`](USER-FLOWS.md)                   | 10 critical user flows with acceptance criteria and "done" definitions     |
| [`ARCHITECTURE.md`](ARCHITECTURE.md)               | Data flow, API surface, SSE patterns, component architecture               |
| [`IMPROVEMENT-BACKLOG.md`](IMPROVEMENT-BACKLOG.md) | Prioritized feature gaps (P0-P3) with implementation hints                 |
| [`E2E-TEST-PLAN.md`](E2E-TEST-PLAN.md)             | 12 Playwright test specs + smoke tests for CI                              |
| [`CONVENTIONS.md`](CONVENTIONS.md)                 | 10 code patterns extracted from codebase — copy-paste templates for agents |

## Evaluation Criteria

From `docs/USER-FLOWS.md`:

| Criterion        | Weight | What to Check                                   |
| ---------------- | ------ | ----------------------------------------------- |
| Functionality    | 30%    | Flow completes end-to-end without errors        |
| Data Consistency | 25%    | State correct across pages, SSE, and API        |
| Error Recovery   | 20%    | Failures handled gracefully with retry          |
| Accessibility    | 15%    | Keyboard-only completion, screen reader support |
| Mobile UX        | 10%    | Works on 375px width                            |
