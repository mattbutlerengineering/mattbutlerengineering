#!/usr/bin/env node

/**
 * e2e-select-specs.mjs — PR-scoped E2E spec selection & dynamic shard sizing.
 *
 * `scripts/e2e-changed-suites.mjs` decides WHICH app suites run (hospitality,
 * marketing, gen). Once a suite is enabled, this module decides whether the PR
 * can safely run an impacted subset of specs (with fewer shards for Hospitality)
 * or must fall back to the full suite.
 *
 * Design invariants (fail-open at every seam):
 *   1. Every Playwright spec on disk is registered in `*_SPEC_REGISTRY` (pinned
 *      bidirectionally by `scripts/__tests__/e2e-select-specs.test.mjs`).
 *   2. Any unregistered spec discovered on disk at runtime is automatically
 *      included in every subset so a brand-new spec can never be dropped.
 *   3. Shared shell, layout, providers, contexts, packages/rialto, shared E2E
 *      harnesses (`api-mocks.ts`, `fixtures.ts`, `auth-*.ts`), Playwright/Vite
 *      configs, workflow files, and ANY unrecognized file under an app's source
 *      tree fail open to `mode: "full"`.
 *   4. Monotonicity: adding another changed path never shrinks the selected
 *      spec list or downgrades `full` to `subset` (required for `--no-renames`
 *      on blobless checkouts).
 *   5. Backend-only PRs (`services/reservations/`, `services/users/`,
 *      `packages/database/` with no frontend changes): 89 of 90 hospitality
 *      specs are 100% `page.route`-mocked (`mockApi`), so only `a11y.test.ts`
 *      and `auth.setup.ts` hit the live services. Running `HOSPITALITY_BACKEND_SMOKE`
 *      on 1 shard still exercises Postgres, Redis, migrations, health probes,
 *      Auth0 preflight, live `a11y.test.ts`, and core app flows in ~2 min
 *      instead of 4 shards x 14 min.
 *   6. Manual dispatches (`all` / `--full`) always select `mode: "full"` across
 *      all suites with the full 4 balanced Hospitality shards.
 *
 * Usage:
 *   node scripts/e2e-select-specs.mjs diff [--summary <file>]
 *   node scripts/e2e-select-specs.mjs all  [--summary <file>]
 */

import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { isE2eIrrelevant, suitesForPaths } from "./e2e-changed-suites.mjs";

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const FULL_HOSPITALITY_SHARDS = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8]);
export const FULL_HOSPITALITY_SHARD_WEIGHTS = "10:14:12:16:15:14:9:10";

/** Thresholds for Hospitality dynamic shard sizing (1 / 2 / 4 / 8 shards). */
const HOSPITALITY_ONE_SHARD_MAX_TESTS = 110;
const HOSPITALITY_TWO_SHARD_MAX_TESTS = 260;
const HOSPITALITY_PROMOTE_TO_FULL_TESTS = 450;
const HOSPITALITY_PROMOTE_TO_FULL_SPEC_RATIO = 0.55;

/** Strict allowlist for emitted spec arguments (prevents shell metacharacters). */
const SAFE_SPEC_ARG = /^e2e\/[a-zA-Z0-9._-]+$/;

/**
 * Exact non-Playwright or separate-config files that live in each app's `e2e/`
 * directory (matching each app's `playwright.config.ts` `testIgnore`).
 */
const EXCLUDED_E2E_FILES = Object.freeze({
  hospitality: new Set([
    "auth.setup.ts",
    "responsive-audit.spec.ts",
    "responsive-auth.setup.ts",
    "mid-month-clock.test.ts",
    "workflow-coverage.test.ts",
    "cancelled-message-locator.test.ts",
    "ui-quality-feedback-mock.test.ts",
    "ui-quality-invite-mock.test.ts",
    "ui-quality-proposal-mock.test.ts",
    "visual.spec.ts",
    "chat-visual.spec.ts",
  ]),
  marketing: new Set(["visual.spec.ts", "workflow-coverage.test.ts"]),
  gen: new Set([]),
});

/**
 * Complete Hospitality Playwright spec registry: filename -> `{ domains, tests }`.
 * `tests` is the approximate Chromium test count used only for 1-vs-2-vs-4 shard sizing.
 */
export const HOSPITALITY_SPEC_REGISTRY = Object.freeze({
  "a11y.test.ts": { domains: ["core"], tests: 1 },
  "auth.spec.ts": { domains: ["core", "auth"], tests: 3 },
  "availability-close-section.spec.ts": { domains: ["availability"], tests: 2 },
  "availability-close.spec.ts": { domains: ["availability"], tests: 13 },
  "availability-demo-week.spec.ts": { domains: ["availability"], tests: 1 },
  "availability-explain-day.spec.ts": { domains: ["availability"], tests: 4 },
  "availability-hub.spec.ts": { domains: ["availability"], tests: 2 },
  "availability-interaction-guards.spec.ts": { domains: ["availability"], tests: 3 },
  "availability-locale.spec.ts": { domains: ["availability", "i18n"], tests: 2 },
  "availability-rail.spec.ts": { domains: ["availability"], tests: 4 },
  "availability-tonight-decisions.spec.ts": { domains: ["availability", "timeline"], tests: 3 },
  "availability-v2.spec.ts": { domains: ["availability"], tests: 6 },
  "availability-walk.spec.ts": { domains: ["availability"], tests: 7 },
  "availability-week-changes.spec.ts": { domains: ["availability"], tests: 1 },
  "big-table.spec.ts": { domains: ["booking-widget", "events", "timeline"], tests: 3 },
  "booking-choose-table.spec.ts": { domains: ["booking-widget"], tests: 5 },
  "booking-browser-back.spec.ts": { domains: ["booking-widget"], tests: 3 },
  "booking-confirmation-back.spec.ts": { domains: ["booking-widget"], tests: 2 },
  "booking-preferred-time.spec.ts": { domains: ["booking-widget"], tests: 3 },
  "booking-widget-availability.spec.ts": { domains: ["booking-widget"], tests: 3 },
  "booking-widget-calendar.spec.ts": { domains: ["booking-widget"], tests: 1 },
  "booking-widget.spec.ts": { domains: ["booking-widget"], tests: 5 },
  "public-demo.spec.ts": { domains: ["demo"], tests: 2 },
  "brand-match.spec.ts": { domains: ["settings", "booking-widget"], tests: 2 },
  "briefing.spec.ts": { domains: ["briefing-dashboard"], tests: 4 },
  "change-booking.spec.ts": { domains: ["booking-widget", "reservations"], tests: 3 },
  "chat-beside-pages.spec.ts": {
    domains: [
      "chat",
      "briefing-dashboard",
      "timeline",
      "reservations",
      "guests",
      "settings",
      "floor-plan",
      "availability",
    ],
    tests: 18,
  },
  "chat-offer-form.spec.ts": { domains: ["chat"], tests: 2 },
  "chat-proposal-card.spec.ts": { domains: ["chat"], tests: 3 },
  "chat-resize.spec.ts": { domains: ["chat", "host-stand", "floor-plan"], tests: 2 },
  "chat-scripted-stream.spec.ts": { domains: ["chat"], tests: 7 },
  "chat-theme-a11y.spec.ts": { domains: ["chat"], tests: 4 },
  "chat-viewport-fit.spec.ts": { domains: ["chat"], tests: 7 },
  "create-entry.spec.ts": { domains: ["waitlist", "reservations", "menus"], tests: 6 },
  "create-reservation.spec.ts": { domains: ["timeline", "reservations"], tests: 4 },
  "dashboard.spec.ts": { domains: ["briefing-dashboard"], tests: 6 },
  "deposit-enabled-config.spec.ts": { domains: ["booking-widget", "timeline"], tests: 2 },
  "error-pages.spec.ts": { domains: ["core", "showcase-errors"], tests: 2 },
  "feedback.spec.ts": { domains: ["showcase-errors"], tests: 3 },
  "floor-plan-chat-proposal.spec.ts": { domains: ["floor-plan", "chat"], tests: 3 },
  "floor-plan-status.spec.ts": { domains: ["floor-plan"], tests: 1 },
  "floor-plan-viewer-gate.spec.ts": { domains: ["floor-plan"], tests: 3 },
  "floor-plan.spec.ts": { domains: ["floor-plan"], tests: 3 },
  "fold-budget.spec.ts": { domains: ["global-guards"], tests: 16 },
  "form-chat-layout.spec.ts": { domains: ["chat"], tests: 27 },
  "form-chat-safety.spec.ts": { domains: ["chat"], tests: 18 },
  "golden-hour.spec.ts": { domains: ["host-stand", "booking-widget"], tests: 2 },
  "guest-assistant.spec.ts": { domains: ["reservations"], tests: 1 },
  "guest-reading-text.spec.ts": { domains: ["reservations", "global-guards"], tests: 4 },
  "guests-table-width.spec.ts": { domains: ["guests"], tests: 5 },
  "guests.spec.ts": { domains: ["guests"], tests: 13 },
  "group-command-center.spec.ts": {
    domains: ["briefing-dashboard", "booking-widget"],
    tests: 6,
  },
  "host-stand.spec.ts": { domains: ["host-stand", "waitlist", "i18n"], tests: 22 },
  "interaction-counter.spec.ts": { domains: ["global-guards"], tests: 3 },
  "invitation.spec.ts": { domains: ["booking-widget"], tests: 1 },
  "locale-sweep.spec.ts": { domains: ["i18n", "global-guards"], tests: 237 },
  "member-booking-window.spec.ts": { domains: ["booking-widget", "guests"], tests: 3 },
  "menus.spec.ts": { domains: ["menus"], tests: 3 },
  "offline-shell.spec.ts": { domains: ["timeline", "floor-plan"], tests: 2 },
  "on-my-way.spec.ts": { domains: ["timeline", "booking-widget"], tests: 2 },
  "onboarding-chat.spec.ts": { domains: ["onboarding", "chat"], tests: 4 },
  "onboarding.spec.ts": { domains: ["onboarding"], tests: 10 },
  "profile.spec.ts": { domains: ["settings"], tests: 1 },
  "realtime-collaboration.spec.ts": { domains: ["timeline"], tests: 3 },
  "recovery-desk.spec.ts": { domains: ["guests"], tests: 4 },
  "regulars-club.spec.ts": { domains: ["guests"], tests: 1 },
  "rehearsal.spec.ts": { domains: ["floor-plan", "timeline"], tests: 3 },
  "reservations.spec.ts": { domains: ["reservations"], tests: 9 },
  "settings.spec.ts": { domains: ["settings"], tests: 7 },
  "showcase-paper-night.spec.ts": { domains: ["showcase-errors"], tests: 7 },
  "slot-alert.spec.ts": { domains: ["waitlist"], tests: 5 },
  "special-requests.spec.ts": { domains: ["booking-widget", "timeline"], tests: 8 },
  "stale-entry-chunk.spec.ts": { domains: ["showcase-errors"], tests: 2 },
  "time-upgrades-guest.spec.ts": { domains: ["reservations"], tests: 4 },
  "time-upgrades.spec.ts": { domains: ["timeline", "settings"], tests: 3 },
  "timeline-focus-return.spec.ts": { domains: ["timeline"], tests: 4 },
  "timeline-intent.spec.ts": { domains: ["timeline"], tests: 3 },
  "timeline-interaction.spec.ts": { domains: ["timeline"], tests: 13 },
  "timeline-keyboard-nav.spec.ts": { domains: ["timeline"], tests: 2 },
  "timeline-phone-dialogs.spec.ts": { domains: ["timeline"], tests: 111 },
  "timeline-stale-focus.spec.ts": { domains: ["timeline"], tests: 11 },
  "timeline.spec.ts": { domains: ["timeline"], tests: 12 },
  "venue-setup-hub.spec.ts": { domains: ["availability", "timeline"], tests: 7 },
  "visual-scroll.spec.ts": { domains: ["availability"], tests: 1 },
  "waitlist.spec.ts": { domains: ["waitlist"], tests: 5 },
  "walkin.spec.ts": { domains: ["timeline"], tests: 6 },
});

/** Always included in every Hospitality PR subset (6 fast tests including live-backend a11y). */
export const HOSPITALITY_CORE_SMOKE = Object.freeze([
  "a11y.test.ts",
  "auth.spec.ts",
  "error-pages.spec.ts",
]);

/**
 * Compact 1-shard smoke suite for backend-only PRs (`services/reservations/`,
 * `services/users/`, `packages/database/`). Because 89 of 90 specs are
 * `page.route`-mocked, only `a11y.test.ts` + `auth.setup.ts` hit the live
 * backend; these 7 specs (~38 tests) verify full backend boot + core flows.
 */
export const HOSPITALITY_BACKEND_SMOKE = Object.freeze([
  "a11y.test.ts",
  "auth.spec.ts",
  "booking-widget.spec.ts",
  "dashboard.spec.ts",
  "error-pages.spec.ts",
  "reservations.spec.ts",
  "timeline.spec.ts",
]);

/** Complete Marketing Playwright spec registry. */
export const MARKETING_SPEC_REGISTRY = Object.freeze({
  "a11y.test.ts": { domains: ["core"], tests: 8 },
  "ai-health.spec.ts": { domains: ["ai-health"], tests: 13 },
  "footer-columns.spec.ts": { domains: ["footer"], tests: 8 },
  "home-narrow-layout.spec.ts": { domains: ["home"], tests: 4 },
  "mobile-menu-history.spec.ts": { domains: ["nav"], tests: 2 },
  "mobile-menu-landscape.spec.ts": { domains: ["nav"], tests: 2 },
  "mobile-overflow.spec.ts": { domains: ["home", "nav"], tests: 16 },
  "navigation.spec.ts": { domains: ["core", "nav"], tests: 14 },
  "not-found.spec.ts": { domains: ["not-found"], tests: 6 },
  "observability-narrow.spec.ts": { domains: ["observability"], tests: 6 },
  "reading-text.spec.ts": {
    domains: ["home", "nav", "status", "ai-health", "observability", "shipped"],
    tests: 16,
  },
  "seo.spec.ts": { domains: ["seo"], tests: 19 },
  "shipped-story-narrow.spec.ts": { domains: ["shipped"], tests: 28 },
  "status.spec.ts": { domains: ["status"], tests: 14 },
});

export const MARKETING_CORE_SMOKE = Object.freeze(["a11y.test.ts", "navigation.spec.ts"]);

/** Complete Gen Playwright spec registry. */
export const GEN_SPEC_REGISTRY = Object.freeze({
  "a11y.test.ts": { domains: ["core"], tests: 2 },
  "auth.spec.ts": { domains: ["auth"], tests: 3 },
  "not-found.spec.ts": { domains: ["not-found"], tests: 3 },
  "playground-layout.spec.ts": { domains: ["playground"], tests: 6 },
  "playground.spec.ts": { domains: ["playground"], tests: 7 },
  "point-and-refine.spec.ts": { domains: ["playground"], tests: 1 },
  "shared-spec.spec.ts": { domains: ["shared-spec"], tests: 4 },
  "skip-link.spec.ts": { domains: ["core"], tests: 1 },
});

export const GEN_CORE_SMOKE = Object.freeze(["a11y.test.ts", "skip-link.spec.ts"]);

/**
 * Narrow domain matchers for Hospitality frontend/e2e paths.
 * Any path under `apps/hospitality/` NOT matched here fails open to `full`.
 */
const HOSPITALITY_NARROW_RULES = [
  // Domain-specific E2E mocks / page objects / helpers / fixtures
  { pattern: /^apps\/hospitality\/e2e\/availability-draft-mock\.ts$/, domains: ["availability"] },
  {
    pattern: /^apps\/hospitality\/e2e\/big-table-mock\.ts$/,
    domains: ["booking-widget", "events"],
  },
  { pattern: /^apps\/hospitality\/e2e\/host-stand-mock\.ts$/, domains: ["host-stand"] },
  { pattern: /^apps\/hospitality\/e2e\/form-chat-forms\.ts$/, domains: ["chat"] },
  { pattern: /^apps\/hospitality\/e2e\/booking-date\.ts$/, domains: ["booking-widget"] },
  {
    pattern: /^apps\/hospitality\/e2e\/manage-reservation-messages\.ts$/,
    domains: ["booking-widget", "reservations"],
  },
  { pattern: /^apps\/hospitality\/e2e\/pages\/timeline-page\.ts$/, domains: ["timeline"] },
  { pattern: /^apps\/hospitality\/e2e\/pages\/availability/, domains: ["availability"] },
  {
    pattern:
      /^apps\/hospitality\/e2e\/helpers\/(close-mock|demo-venue|editor-surfaces|empty-venue-mock|engine-days-mock|first-paint|quick-setup-scenarios|scenario-fixtures|shared-config-mock|visual-scroll|week-dates)\.ts$/,
    domains: ["availability"],
  },
  {
    pattern: /^apps\/hospitality\/e2e\/helpers\/choose-radio\.ts$/,
    domains: ["availability", "settings"],
  },
  {
    pattern: /^apps\/hospitality\/e2e\/helpers\/interaction-counter\.ts$/,
    domains: ["availability", "global-guards"],
  },
  {
    pattern: /^apps\/hospitality\/e2e\/helpers\/pin-clock\.ts$/,
    domains: ["availability", "timeline", "settings"],
  },
  {
    pattern: /^apps\/hospitality\/e2e\/fixtures\/(locale-sweep-|toolbar-checks)/,
    domains: ["i18n"],
  },
  { pattern: /^apps\/hospitality\/e2e\/fixtures\/chat-stream\//, domains: ["chat"] },
  // testIgnored specs/harnesses, visual/journey/responsive configs, build/test helpers, and lint/meta configs (never executed by e2e.yml)
  {
    pattern:
      /^apps\/hospitality\/(e2e\/(journeys\/|launch-demo\/|screenshots\/|fixtures\/visual\/|fixtures\/floor-plan-detail-visual\.json$|helpers\/visual-capture\.ts$|visual\.spec\.ts$|chat-visual\.spec\.ts$|ui-quality\.capture\.ts$|noise-floor-perturbation\.css$|__rule-fixture__\.ts$|cancelled-message-locator\.test\.ts$|mid-month-clock\.test\.ts$|ui-quality-(feedback|invite|proposal)-mock\.test\.ts$|responsive-.*|workflow-coverage\.test\.ts$|fixtures\/.*\.test\.tsx?$)|playwright\.(visual|noise-floor|journey|responsive)\.config\.ts$|scripts\/|src\/test\/|\.claude\/|\.coverage-thresholds\.json$|\.cursorrules$|\.env\.example$|\.gitignore$|eslint\.config\.js$|eslint-suppressions\.json$)/,
    domains: ["core"],
  },
  // Chat constants and timeline utils
  { pattern: /^apps\/hospitality\/src\/constants\/chat/, domains: ["chat"] },
  { pattern: /^apps\/hospitality\/src\/utils\/timeline-/, domains: ["timeline"] },

  // Availability & setup hub
  {
    pattern:
      /^apps\/hospitality\/src\/(components\/availability(-guide)?\/|pages\/Availability[^/]*$|hooks\/use(Availability|Closures|HolidayDecisions|DayTrace|WalkRequest|BookingRulesUndo|OpenTimes|RefreshAvailability|Tonight|LastServiceDate)[^/]*$)/,
    domains: ["availability"],
  },

  // Timeline, seating, walk-in, SSE realtime, offline
  {
    pattern:
      /^apps\/hospitality\/src\/(components\/(timeline|seating|venue-tonight-note)\/|pages\/(TimelinePage|timeline-)[^/]*$|hooks\/(useTimeline|useSeatReservation|useSSESync|useStaffTonight|useGuestSignalBadges|useTodayLine|useArrivalAlerts|useApproveAutopilotMove|useAutopilot|useTonightAutopilot|useLostDemand|live-reservation-toast|sse-query-keys)[^/]*$)/,
    domains: ["timeline"],
  },

  // Public booking widget, manage reservation, invites, deposits, events / big-table
  {
    pattern:
      /^apps\/hospitality\/src\/(components\/(booking-widget|manage-reservation|events|venue-table-choice)\/|pages\/(PublicBookingPage|BookingWidgetDemoPage|ManageReservationPage|InvitePage|ProposalPage|ProposalAccept|EventsPage|EventRequestDetailPage|highlight-embed-code)[^/]*$|hooks\/use(ChangeBooking|CancellationQuote|Deposits|EventRequests|PublicApiClient|StaffBookingCheck)[^/]*$)/,
    domains: ["booking-widget"],
  },

  // Chat & form-chat & agent panels
  {
    pattern:
      /^apps\/hospitality\/src\/(components\/(chat|form-chat|agent-autonomy|agent-memory)\/|pages\/ChatPage[^/]*$|hooks\/(useChat|useRefreshingChatStream|useAgent|plain-chat-errors)[^/]*$)/,
    domains: ["chat"],
  },

  // Floor plans & rehearsal
  { pattern: /^apps\/hospitality\/public\/floor-plan\//, domains: ["floor-plan"] },
  {
    pattern:
      /^apps\/hospitality\/src\/(components\/(floor-plan|rehearsal)\/|pages\/(FloorPlans?Page|FloorPlanEditorPage|RehearsalTimelinePage)[^/]*$|hooks\/(useFloorPlan|useFloorTextures|useTables|useTableCombinations|useSectionNames|floor-plan-draft-reducer)[^/]*$)/,
    domains: ["floor-plan"],
  },

  // Host stand & golden hour
  {
    pattern:
      /^apps\/hospitality\/src\/(components\/(host-stand|golden-hour)\/|pages\/HostStandPage[^/]*$|hooks\/use(Presence|SeatWaitlistEntry|TableGuestSignalBadges)[^/]*$)/,
    domains: ["host-stand"],
  },

  // Guests / CRM / Regulars Club
  {
    pattern:
      /^apps\/hospitality\/src\/(components\/crm\/|pages\/GuestsPage[^/]*$|hooks\/use(Guest|RegularsClub)[^/]*$)/,
    domains: ["guests"],
  },

  // The guest's assistant-link card: its spec sits in "reservations", beside booking-widget's rule
  {
    pattern: /^apps\/hospitality\/src\/components\/manage-reservation\/GuestAssistantCard[^/]*$/,
    domains: ["reservations"],
  },

  // Reservations list
  {
    pattern:
      /^apps\/hospitality\/src\/(components\/reservations\/|pages\/ReservationsPage[^/]*$|hooks\/use(Reservations|ReservationDisplay)[^/]*$)/,
    domains: ["reservations"],
  },

  // Waitlist
  {
    pattern:
      /^apps\/hospitality\/src\/(components\/waitlist\/|pages\/WaitlistPage[^/]*$|hooks\/useWaitlist[^/]*$)/,
    domains: ["waitlist"],
  },

  // Shared create-entry overlay (ADR-107)
  {
    pattern:
      /^apps\/hospitality\/src\/(components\/CreateEntryDialog[^/]*$|hooks\/useCreateEntry[^/]*$|create-entry-pattern\.test\.ts$)/,
    domains: ["waitlist", "reservations", "menus"],
  },

  // Onboarding
  {
    pattern:
      /^apps\/hospitality\/src\/(components\/venue-onboarding\/|layouts\/OnboardingLayout[^/]*$|pages\/VenueOnboardingPage[^/]*$)/,
    domains: ["onboarding"],
  },

  // Menus
  {
    pattern:
      /^apps\/hospitality\/src\/(components\/menus\/|pages\/(MenusPage|PublicMenu)[^/]*$|hooks\/useMenus[^/]*$)/,
    domains: ["menus"],
  },

  // Briefing & Dashboard
  {
    pattern:
      /^apps\/hospitality\/src\/(components\/(dashboard|PreServiceNudges|KpiStat)[^/]*|pages\/(BriefingPage|HomePage|NightSummaryPage)[^/]*$|hooks\/use(Briefing|PreServiceNudges|DashboardStatsQuery|EndOfService)[^/]*$)/,
    domains: ["briefing-dashboard"],
  },

  // Settings, Theme, Profile, Access Tokens, Venue Site, Team, Venue Knowledge
  {
    pattern:
      /^apps\/hospitality\/src\/(components\/(settings|venue-theme|venue-profile|venue-team|venue-site|access-tokens|terminology|help|LanguageRegionCard|StaffLocaleSwitcher)[^/]*|pages\/(SettingsPage|HelpPage)[^/]*$|hooks\/use(AccessTokens|Users|VenueKnowledge|VenuePolicy|VenueTeam|VenueReadiness)[^/]*$|lib\/venue-theme[^/]*$)/,
    domains: ["settings"],
  },

  // Showcase, Error Pages, Feedback
  {
    pattern:
      /^apps\/hospitality\/src\/(components\/(showcase|error-page|FeedbackControl)[^/]*|pages\/(NotFoundPage|AuthFailurePage|SignOutPage)[^/]*$)/,
    domains: ["showcase-errors"],
  },

  // Time upgrades (pilot report, settings mode card, history & status bar)
  {
    pattern: /^apps\/hospitality\/src\/hooks\/useTimeUpgrades[^/]*$/,
    domains: ["briefing-dashboard", "settings", "timeline"],
  },

  // Localization catalogs & locale helpers
  {
    pattern: /^apps\/hospitality\/src\/i18n\//,
    domains: ["i18n"],
  },
];

const HOSPITALITY_BACKEND_PREFIXES = [
  "services/reservations/",
  "services/users/",
  "packages/database/",
];

const MARKETING_NARROW_RULES = [
  // testIgnored visual specs/assets, visual-only configs, and lint-only configs (never executed by e2e.yml)
  {
    pattern:
      /^apps\/marketing\/(e2e\/(visual\.spec\.ts$|screenshots\/|fixtures\/visual\/|noise-floor-perturbation\.css$|ui-quality\.capture\.ts$|workflow-coverage\.test\.ts$)|playwright\.(visual|noise-floor)\.config\.ts$|eslint\.config\.js$|eslint-suppressions\.json$)/,
    domains: ["core"],
  },
  { pattern: /^apps\/marketing\/src\/data\/ai-health\.ts$/, domains: ["ai-health", "status"] },
  {
    pattern: /^apps\/marketing\/src\/data\/ai-health-trends\.ts$/,
    domains: ["ai-health", "observability"],
  },
  { pattern: /^apps\/marketing\/public\/(sitemap\.xml|robots\.txt)$/, domains: ["seo"] },
  { pattern: /^apps\/marketing\/src\/pages\/StatusPage/, domains: ["status"] },
  { pattern: /^apps\/marketing\/src\/pages\/AiHealthPage/, domains: ["ai-health"] },
  {
    pattern: /^apps\/marketing\/src\/(pages\/Shipped|components\/ShippedVideo|data\/shipped)/,
    domains: ["shipped"],
  },
  {
    pattern:
      /^apps\/marketing\/src\/(pages\/(ObservabilityPage|MetricsPage|AcmmPage)|components\/(TrendChart|DashboardPurpose|factory\/))/,
    domains: ["observability"],
  },
  {
    pattern:
      /^apps\/marketing\/src\/(pages\/HomePage|components\/(HeroSection|ProjectsSection|ProjectCard|ProofStrip|ContactSection))/,
    domains: ["home"],
  },
  {
    pattern: /^apps\/marketing\/src\/pages\/(NotFoundPage|not-found-copy)/,
    domains: ["not-found"],
  },
];

const GEN_NARROW_RULES = [
  // Vitest fixture tests, lint-only configs, and static non-runtime files (never executed by e2e.yml)
  {
    pattern:
      /^apps\/gen\/(e2e\/fixtures\/.*\.test\.tsx?$|eslint\.config\.js$|eslint-suppressions\.json$|\.env\.example$|public\/robots\.txt$)/,
    domains: ["core"],
  },
  {
    pattern: /^apps\/gen\/src\/(pages\/(NotFoundPage|not-found-copy)|not-found-route)/,
    domains: ["not-found"],
  },
  { pattern: /^apps\/gen\/src\/pages\/SharedSpecPage/, domains: ["shared-spec"] },
  { pattern: /^apps\/gen\/src\/(components\/LoginLanding|auth-config)/, domains: ["auth"] },
  {
    pattern:
      /^apps\/gen\/src\/(pages\/(PlaygroundPage|usePlayground|create.*Prompt|classifyGenerationError)|components\/(PromptBar|HistoryPanel|TemplateGallery|PreviewPane|JsonInspector|NodeInspector|KeyboardShortcuts)|hooks\/use(PanelLayout|Playground|Shortcuts|SpecDiffHistory|GenStream))/,
    domains: ["playground"],
  },
];

/**
 * Discover real Playwright specs on disk for a suite (matching its `playwright.config.ts`).
 *
 * @param {"hospitality" | "marketing" | "gen"} suite
 * @param {string} [root]
 * @returns {string[]} sorted basenames
 */
export function discoverSuiteSpecs(suite, root = DEFAULT_ROOT) {
  const dir = join(root, "apps", suite, "e2e");
  if (!existsSync(dir)) return [];
  const excluded = EXCLUDED_E2E_FILES[suite];
  return readdirSync(dir)
    .filter((name) => {
      if (excluded.has(name)) return false;
      return name.endsWith(".spec.ts") || name === "a11y.test.ts";
    })
    .sort();
}

function specsForDomains(registry, domains) {
  const out = [];
  for (const [spec, meta] of Object.entries(registry)) {
    if (meta.domains.some((d) => domains.has(d))) {
      out.push(spec);
    }
  }
  return out;
}

function toSafeSpecArgs(basenames) {
  return [...new Set(basenames)].sort().map((name) => {
    const arg = `e2e/${name}`;
    if (!SAFE_SPEC_ARG.test(arg)) {
      throw new Error(`Refusing unsafe E2E spec argument: ${arg}`);
    }
    return arg;
  });
}

/**
 * Compute Hospitality spec selection & dynamic shard plan.
 */
function selectHospitality(relevantPaths, onDisk) {
  const allSpecs = onDisk ?? Object.keys(HOSPITALITY_SPEC_REGISTRY).sort();
  const unregistered = allSpecs.filter((s) => !(s in HOSPITALITY_SPEC_REGISTRY));

  const fullPlan = (reason) => ({
    mode: "full",
    shards: [...FULL_HOSPITALITY_SHARDS],
    shardWeights: FULL_HOSPITALITY_SHARD_WEIGHTS,
    specs: [],
    domains: ["full"],
    estimatedTests: Object.values(HOSPITALITY_SPEC_REGISTRY).reduce((a, b) => a + b.tests, 0),
    totalSpecs: allSpecs.length,
    reason,
  });

  const selectedDomains = new Set();
  const directSpecs = new Set();
  let backendTouched = false;
  let frontendTouched = false;

  for (const path of relevantPaths) {
    // Non-hospitality-app paths that belong to hospitality's suite filter:
    if (!path.startsWith("apps/hospitality/")) {
      if (HOSPITALITY_BACKEND_PREFIXES.some((prefix) => path.startsWith(prefix))) {
        backendTouched = true;
        continue;
      }
      // Anything else in hospitality's suite filter (packages/rialto, workflows,
      // scripts/e2e-*.mjs, etc.) is cross-cutting -> fail open to full.
      if (suitesForPaths([path]).hospitality) {
        return fullPlan(`shared dependency changed (${path})`);
      }
      continue;
    }

    frontendTouched = true;

    // Direct edit to a single Playwright spec file
    const directSpecMatch = /^apps\/hospitality\/e2e\/([^/]+)$/.exec(path);
    if (
      directSpecMatch &&
      (directSpecMatch[1].endsWith(".spec.ts") || directSpecMatch[1] === "a11y.test.ts") &&
      !EXCLUDED_E2E_FILES.hospitality.has(directSpecMatch[1])
    ) {
      directSpecs.add(directSpecMatch[1]);
      continue;
    }

    // Check narrow domain rules
    let matchedRule = false;
    for (const rule of HOSPITALITY_NARROW_RULES) {
      if (rule.pattern.test(path)) {
        for (const d of rule.domains) selectedDomains.add(d);
        matchedRule = true;
      }
    }

    // Fail OPEN: any unmapped or shared file under apps/hospitality/ runs full
    if (!matchedRule) {
      return fullPlan(`shared or unmapped hospitality file (${path})`);
    }
  }

  // Build selected spec set
  const selectedBasenames = new Set([...HOSPITALITY_CORE_SMOKE, ...unregistered, ...directSpecs]);

  if (backendTouched) {
    for (const s of HOSPITALITY_BACKEND_SMOKE) selectedBasenames.add(s);
  }
  if (selectedDomains.size > 0) {
    for (const s of specsForDomains(HOSPITALITY_SPEC_REGISTRY, selectedDomains)) {
      selectedBasenames.add(s);
    }
  }

  // Estimate test count for dynamic sharding
  let estimatedTests = 0;
  for (const spec of selectedBasenames) {
    estimatedTests += HOSPITALITY_SPEC_REGISTRY[spec]?.tests ?? 10;
  }

  // Promote to full if subset covers most of the suite anyway
  if (
    estimatedTests >= HOSPITALITY_PROMOTE_TO_FULL_TESTS ||
    selectedBasenames.size / Math.max(allSpecs.length, 1) >= HOSPITALITY_PROMOTE_TO_FULL_SPEC_RATIO
  ) {
    return fullPlan(
      `subset spans ${selectedBasenames.size}/${allSpecs.length} specs (~${estimatedTests} tests); running full`
    );
  }

  const shards =
    estimatedTests <= HOSPITALITY_ONE_SHARD_MAX_TESTS
      ? [1]
      : estimatedTests <= HOSPITALITY_TWO_SHARD_MAX_TESTS
        ? [1, 2]
        : [1, 2, 3, 4];
  const labels = [
    ...(!frontendTouched && backendTouched ? ["backend-smoke"] : []),
    ...[...selectedDomains].sort(),
    ...(directSpecs.size > 0 ? ["direct-spec"] : []),
  ];
  const specs = toSafeSpecArgs(selectedBasenames);

  return {
    mode: "subset",
    shards,
    shardWeights: "",
    specs,
    domains: labels.length > 0 ? labels : ["core"],
    estimatedTests,
    totalSpecs: allSpecs.length,
    reason: `subset: ${specs.length}/${allSpecs.length} specs (~${estimatedTests} tests, ${labels.join("+") || "core"})`,
  };
}

/**
 * Compute Marketing or Gen spec selection (fail-open).
 */
function selectSimpleSuite({ suite, relevantPaths, registry, coreSmoke, rules, onDisk }) {
  const prefix = `apps/${suite}/`;
  const allSpecs = onDisk ?? Object.keys(registry).sort();
  const unregistered = allSpecs.filter((s) => !(s in registry));

  const fullPlan = (reason) => ({
    mode: "full",
    specs: [],
    domains: ["full"],
    totalSpecs: allSpecs.length,
    reason,
  });

  const selectedDomains = new Set();
  const directSpecs = new Set();

  for (const path of relevantPaths) {
    if (!path.startsWith(prefix)) {
      if (suitesForPaths([path])[suite]) {
        return fullPlan(`shared dependency changed (${path})`);
      }
      continue;
    }

    const directMatch = new RegExp(`^apps/${suite}/e2e/([^/]+)$`).exec(path);
    if (
      directMatch &&
      (directMatch[1].endsWith(".spec.ts") || directMatch[1] === "a11y.test.ts") &&
      !EXCLUDED_E2E_FILES[suite].has(directMatch[1])
    ) {
      directSpecs.add(directMatch[1]);
      continue;
    }

    let matchedRule = false;
    for (const rule of rules) {
      if (rule.pattern.test(path)) {
        for (const d of rule.domains) selectedDomains.add(d);
        matchedRule = true;
      }
    }

    if (!matchedRule) {
      return fullPlan(`shared or unmapped ${suite} file (${path})`);
    }
  }

  const selectedBasenames = new Set([...coreSmoke, ...unregistered, ...directSpecs]);
  for (const s of specsForDomains(registry, selectedDomains)) {
    selectedBasenames.add(s);
  }

  if (selectedBasenames.size >= Math.ceil(allSpecs.length * 0.7)) {
    return fullPlan(
      `subset spans ${selectedBasenames.size}/${allSpecs.length} specs; running full`
    );
  }

  const labels = [...[...selectedDomains].sort(), ...(directSpecs.size > 0 ? ["direct-spec"] : [])];
  const specs = toSafeSpecArgs(selectedBasenames);
  return {
    mode: "subset",
    specs,
    domains: labels.length > 0 ? labels : ["core"],
    totalSpecs: allSpecs.length,
    reason: `subset: ${specs.length}/${allSpecs.length} specs (${labels.join("+") || "core"})`,
  };
}

/**
 * Pure planner: given changed paths (from `origin/main...HEAD`), produce the
 * per-suite execution plan (mode, specs, dynamic Hospitality shards & weights).
 *
 * @param {string[]} changedPaths
 * @param {{ specsOnDisk?: Partial<Record<"hospitality" | "marketing" | "gen", string[]>>, root?: string }} [options]
 */
export function selectSpecsForPaths(changedPaths, options = {}) {
  const root = options.root ?? DEFAULT_ROOT;
  const relevant = changedPaths.filter((p) => !isE2eIrrelevant(p));
  const specsOnDisk = options.specsOnDisk ?? {
    hospitality: discoverSuiteSpecs("hospitality", root),
    marketing: discoverSuiteSpecs("marketing", root),
    gen: discoverSuiteSpecs("gen", root),
  };

  return {
    hospitality: selectHospitality(relevant, specsOnDisk.hospitality),
    marketing: selectSimpleSuite({
      suite: "marketing",
      relevantPaths: relevant,
      registry: MARKETING_SPEC_REGISTRY,
      coreSmoke: MARKETING_CORE_SMOKE,
      rules: MARKETING_NARROW_RULES,
      onDisk: specsOnDisk.marketing,
    }),
    gen: selectSimpleSuite({
      suite: "gen",
      relevantPaths: relevant,
      registry: GEN_SPEC_REGISTRY,
      coreSmoke: GEN_CORE_SMOKE,
      rules: GEN_NARROW_RULES,
      onDisk: specsOnDisk.gen,
    }),
  };
}

/** Full-suite plan for manual dispatch, `--full`, or fallback on diff error. */
export function selectAllSuitesFull(root = DEFAULT_ROOT) {
  const hospCount =
    discoverSuiteSpecs("hospitality", root).length || Object.keys(HOSPITALITY_SPEC_REGISTRY).length;
  const mktCount =
    discoverSuiteSpecs("marketing", root).length || Object.keys(MARKETING_SPEC_REGISTRY).length;
  const genCount = discoverSuiteSpecs("gen", root).length || Object.keys(GEN_SPEC_REGISTRY).length;
  return {
    hospitality: {
      mode: "full",
      shards: [...FULL_HOSPITALITY_SHARDS],
      shardWeights: FULL_HOSPITALITY_SHARD_WEIGHTS,
      specs: [],
      domains: ["full"],
      estimatedTests: Object.values(HOSPITALITY_SPEC_REGISTRY).reduce((a, b) => a + b.tests, 0),
      totalSpecs: hospCount,
      reason: "full suite",
    },
    marketing: {
      mode: "full",
      specs: [],
      domains: ["full"],
      totalSpecs: mktCount,
      reason: "full suite",
    },
    gen: {
      mode: "full",
      specs: [],
      domains: ["full"],
      totalSpecs: genCount,
      reason: "full suite",
    },
  };
}

/** Format plan as `$GITHUB_OUTPUT` lines (single-line key=value pairs). */
export function formatGithubOutputs(plan) {
  const sanitize = (s) =>
    String(s)
      .replace(/[\r\n]+/g, " ")
      .trim();
  return [
    `hospitality_mode=${plan.hospitality.mode}`,
    `hospitality_shards=${JSON.stringify(plan.hospitality.shards)}`,
    `hospitality_shard_weights=${plan.hospitality.shardWeights}`,
    `hospitality_specs=${plan.hospitality.specs.join(" ")}`,
    `hospitality_reason=${sanitize(plan.hospitality.reason)}`,
    `marketing_mode=${plan.marketing.mode}`,
    `marketing_specs=${plan.marketing.specs.join(" ")}`,
    `marketing_reason=${sanitize(plan.marketing.reason)}`,
    `gen_mode=${plan.gen.mode}`,
    `gen_specs=${plan.gen.specs.join(" ")}`,
    `gen_reason=${sanitize(plan.gen.reason)}`,
  ].join("\n");
}

/** Format a human-readable Markdown summary for `$GITHUB_STEP_SUMMARY`. */
export function formatStepSummary(plan, activeSuites) {
  const rows = [
    ["Hospitality", activeSuites?.hospitality ?? true, plan.hospitality],
    ["Marketing", activeSuites?.marketing ?? true, plan.marketing],
    ["Gen", activeSuites?.gen ?? true, plan.gen],
  ].map(([name, active, p]) => {
    if (!active) return `| ${name} | skipped | — | no relevant changes |`;
    const shards = "shards" in p ? `${p.shards.length}` : "1";
    const scope =
      p.mode === "full"
        ? `full (${p.totalSpecs} specs)`
        : `subset (${p.specs.length}/${p.totalSpecs} specs)`;
    return `| ${name} | ${scope} | ${shards} | ${p.reason} |`;
  });
  return [
    "### E2E PR Spec Selection",
    "",
    "| Suite | Mode | Shards | Rationale |",
    "|-------|------|--------|-----------|",
    ...rows,
    "",
  ].join("\n");
}

/** Blobless-safe diff identical to `scripts/e2e-changed-suites.mjs`. */
function changedPathsAgainstMain() {
  return execFileSync("git", ["diff", "--name-only", "--no-renames", "origin/main...HEAD"], {
    encoding: "utf-8",
  })
    .split("\n")
    .filter(Boolean);
}

function readFlag(args, flag) {
  const idx = args.indexOf(flag);
  return idx !== -1 ? (args[idx + 1] ?? "") : "";
}

function main() {
  const args = process.argv.slice(2);
  const subcommand = args[0];
  const summaryPath = readFlag(args, "--summary");

  let plan;
  let activeSuites;

  if (subcommand === "all") {
    plan = selectAllSuitesFull();
    activeSuites = { hospitality: true, marketing: true, gen: true };
  } else if (subcommand === "diff") {
    try {
      const paths = changedPathsAgainstMain();
      activeSuites = suitesForPaths(paths);
      plan = selectSpecsForPaths(paths);
    } catch {
      // Fail OPEN if git diff fails: run full suites.
      plan = selectAllSuitesFull();
      activeSuites = { hospitality: true, marketing: true, gen: true };
    }
  } else {
    console.error("Usage: e2e-select-specs.mjs diff|all [--summary <file>]");
    process.exit(1);
  }

  process.stdout.write(`${formatGithubOutputs(plan)}\n`);
  if (summaryPath) {
    appendFileSync(summaryPath, formatStepSummary(plan, activeSuites), "utf-8");
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
