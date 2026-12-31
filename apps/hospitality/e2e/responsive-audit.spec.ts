/**
 * Visual regression floor for hospitality
 * (docs/features/ui-quality-loop/architecture.md § Components "VR floor").
 *
 * One full-page screenshot per (ledger `page` row × viewport), public and
 * `auth0` rows alike — the `setup` project's stored Auth0 session covers the
 * gated ones. The route set is read from `metrics/ui-quality-ledger.jsonl` at
 * test time — data, not an import — so a route added to the app fails here
 * with a missing snapshot instead of going silently uncovered. Parameterised
 * routes resolve through `scripts/ui-quality/route-fixtures.json`.
 *
 * Every page runs against `mockedPage` (api-mocks.ts) under a fixed clock. The
 * instant is a constant, not the runner's day: a baseline that renders "today"
 * would change every day it is compared. The reservations list is re-served
 * on FIXED_NOW's day (mockApi dates it on the runner's real one, which the
 * fixed clock never shows), so `/` and `timeline` baseline a populated grid.
 *
 * Every row asserts it landed on the route it asked for before the shot — a
 * guard redirect would otherwise baseline the page it redirected to. `admin`
 * is captured with the `admin` permission on the stored session (review M5).
 *
 * A baseline of an error state records the error as correct, so three things
 * are pinned here rather than trusted (Verify's e2e-selector-drift-reviewer
 * FLAG, breakdown Milestone 5b):
 *  - every same-origin `/api/` or `/public/` request no mock answered is
 *    recorded and fails the row, so a new endpoint cannot bake an error card
 *    into a baseline;
 *  - the stored session's `expires_at` (and the `iat`/`exp` claims
 *    ProfilePage counts down from) is re-based on FIXED_NOW. A token
 *    minted today sits months past the fixed instant, and `useAccessToken`
 *    schedules its refresh as a `setTimeout` of that distance — past the
 *    2^31-1 ms ceiling, which fires at once and paints "Your session couldn't
 *    renew";
 *  - the event stream is answered in-page and held open. The network mock
 *    ends its body, and SseClient reconnects about once a second, flipping the
 *    live indicator between frames.
 *
 * The web fonts (index.html loads DM Sans, DM Mono and Bricolage Grotesque from
 * Google Fonts) are answered from frozen copies in `e2e/fixtures/visual/fonts/`.
 * Fetched live, marketing's pages rendered with fractionally different text
 * advances from one Linux runner to the next (apps/marketing/e2e/visual.spec.ts),
 * which no pixel budget absorbs. A font file with no frozen copy fails the row
 * like an unmocked API call.
 *
 * Baselines are not tracked: CI captures them on main and plants them in
 * e2e/screenshots/ on a PR (scripts/visual-baselines.mjs).
 * Run only through playwright.visual.config.ts.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { RESPONSIVE_PROBE } from "./responsive-probe.js";
import { installStressData, STRESS_ROWS } from "./responsive-stress.js";

/** RESPONSIVE_DATA=stress inflates every list response and lengthens names (ADR-055). */
/** Widest viewport audited with a coarse pointer. */
const TOUCH_MAX_WIDTH = 1024;
const STRESS = process.env.RESPONSIVE_DATA === "stress";
const OUT =
  process.env.RESPONSIVE_OUT ?? (STRESS ? "/tmp/responsive-audit-stress" : "/tmp/responsive-audit");
mkdirSync(OUT, { recursive: true });
import {
  buildAvailabilityConfigFixture,
  buildBriefingTableFixture,
  buildDepositEnabledPublicVenueConfigFixture,
  buildDepositsFixture,
  buildSlotsBody,
  mockWalk,
} from "./api-mocks.js";
import type { Page } from "@playwright/test";
import { test as base, expect } from "./fixtures.js";
import { HIDDEN_GROUP_RECOGNITION } from "./fixtures/group-recognition-mock.js";

const APP = "hospitality";

const REPO_ROOT = new URL("../../../", import.meta.url);
const LEDGER = new URL("metrics/ui-quality-ledger.jsonl", REPO_ROOT);
const FIXTURES = new URL("scripts/ui-quality/route-fixtures.json", REPO_ROOT);

/** The ui-quality VIEWPORTS (scripts/ui-quality/config.mjs). */
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
] as const;

/**
 * Captures a route gets on top of VIEWPORTS (#10235). The sidebar's Account section sits below
 * the fold of the sidebar's own `overflow-y: auto` container, which a fullPage capture cannot
 * reach at 720px; `profile` at 1100px tall shows it.
 */
const EXTRA_VIEWPORTS: Record<string, readonly { width: number; height: number }[]> = {};

/**
 * 17:30 UTC: just before the fixture's 18:00 first seating. The timeline
 * scrolls its grid to "now", so a morning instant leaves every block off-screen.
 */
const FIXED_NOW = new Date("2026-06-15T17:30:00Z");

/** Captured with its deposit form showing, not the expired-hold screen (#15365). */
const CHECKOUT = "book/:venueSlug/checkout";

/** Same-origin API traffic: what the preview server would otherwise 404/502. */
const isAppApi = (url: URL) =>
  url.hostname === "localhost" && /^\/(api|public)\//.test(url.pathname);

/**
 * Frozen copy of the Google Fonts stylesheet and of the latin font files the
 * app's routes request from it. Refresh them with the baselines, and only then.
 */
const FONT_DIR = new URL("fixtures/visual/fonts/", import.meta.url);
const FONT_CSS = readFileSync(new URL("fonts.css", FONT_DIR), "utf8");
const FONT_FILES: Record<string, Buffer> = Object.fromEntries(
  readdirSync(FONT_DIR)
    .filter((name) => name.endsWith(".woff2"))
    .map((name) => [name, readFileSync(new URL(name, FONT_DIR))])
);

/** Google Fonts' stylesheet host and font-file host. */
const isFontRequest = (url: URL) =>
  url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com";

/** FIXED_NOW's calendar day, in the pinned UTC zone. */
const DAY = FIXED_NOW.toISOString().slice(0, 10);
const at = (hhmm: string) => `${DAY}T${hhmm}:00.000Z`;

/**
 * The manage page swaps its details and calendar cards for the night-of card on the booking's
 * venue day (ADR-029). The manage fixture is dated on FIXED_NOW's day, and the committed
 * `reservations-manage` baselines show the standard layout, so that row reads a clock one day
 * earlier: same booking, same strings, standard layout. The night-of layout is covered by
 * ManageReservationPage.test.tsx; a screenshot row for it needs a new baseline (a human step).
 */
const MANAGE_STANDARD_LAYOUT_NOW = new Date(FIXED_NOW.getTime() - 24 * 60 * 60 * 1000);

const VENUE = { id: "ven_e2e_001", name: "E2E Test Bistro", slug: "e2e-test-bistro" } as const;

function briefingEntry(id: string, start: string, end: string, guestName: string, extra: object) {
  return {
    id,
    date: DAY,
    startTime: at(start),
    endTime: at(end),
    partySize: 2,
    status: "CONFIRMED",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    guestName,
    guestId: `gst_${id}`,
    userId: null,
    occasion: null,
    seatingPreference: null,
    tableId: "tbl_e2e_001",
    table: buildBriefingTableFixture(),
    venueId: VENUE.id,
    createdAt: at("00:00"),
    updatedAt: at("00:00"),
    guest: {
      id: `gst_${id}`,
      name: guestName,
      lastVisit: null,
      notes: null,
      staffNotes: [],
      communicationPreference: null,
      visitCount: 0,
      dietaryRestrictions: null,
      tags: [],
    },
    ...extra,
  };
}

/**
 * The plan behind `/floor-plans/:id`, with a room shell (walls, one window) and
 * a plan floor (#7846, #7893). Scoped to this spec: the shared mockApi plan stays
 * bare for the specs that assert on an empty canvas.
 */
const FLOOR_PLAN_DETAIL = (
  JSON.parse(
    readFileSync(new URL("fixtures/floor-plan-detail-visual.json", import.meta.url), "utf8")
  ) as { data: unknown }
).data;

const MENU_SUMMARY = {
  id: "menu_vr_1",
  name: "Dinner",
  slug: "dinner",
  description: null,
  displayOrder: 0,
};

/**
 * Endpoints the page rows reach that `mockApi` deliberately leaves to each spec
 * (briefing.spec.ts, floor-plan-status.spec.ts mount their own). Registered
 * after mockApi, so these win; every value is a constant on FIXED_NOW's day.
 */
const VISUAL_ROUTES: ReadonlyArray<readonly [RegExp, unknown]> = [
  [
    /\/api\/v1\/briefing\?/,
    [
      briefingEntry("dinner", "18:30", "20:00", "Priya Shah", {
        partySize: 4,
        occasion: "anniversary",
      }),
      briefingEntry("late", "21:00", "22:30", "Jordan Lee", {}),
    ],
  ],
  [
    /\/api\/v1\/guests\/lapsing\?/,
    [
      {
        guestId: "gst_lapsing",
        name: "Morgan Reyes",
        email: "morgan@example.com",
        phone: null,
        communicationPreference: "email_only",
        avgFrequencyDays: 21,
        daysSinceLastVisit: 49,
        daysOverdue: 28,
      },
    ],
  ],
  [/\/api\/v1\/floor-plans\/fp_e2e_001$/, FLOOR_PLAN_DETAIL],
  [/\/api\/v1\/venues\/[^/?]+\/table-statuses$/, [{ tableId: "tbl_e2e_001", status: "available" }]],
  // availability/history (C2.6) reads the change log; an empty log is its first-run state.
  [/\/api\/v1\/venues\/[^/?]+\/availability\/changes\?/, { total: 0, offset: 0, items: [] }],
  // night (#9483): the end-of-service summary, so the baseline shows figures, not an error.
  [
    /\/api\/v1\/reservations\/metrics\/end-of-service\?/,
    { date: DAY, venueId: VENUE.id, covers: 84, tableTurns: 31, noShows: 1, turnedAway: null },
  ],
  // timeline (#9492): no Autopilot suggestions, so the baseline is unchanged (the panel renders nothing).
  [
    /\/api\/v1\/reservations\/metrics\/autopilot-proposals\?/,
    { date: DAY, venueId: VENUE.id, moves: [] },
  ],
  // home (#9485): the turned-away heatmap, so the baseline shows the grid, not an error.
  [
    /\/api\/v1\/reservations\/metrics\/lost-demand\?/,
    {
      venueId: VENUE.id,
      from: DAY,
      to: DAY,
      total: 14,
      cells: [
        { weekday: 5, hour: 19, searches: 6 },
        { weekday: 6, hour: 20, searches: 4 },
      ],
      anyTime: [{ weekday: 0, searches: 4 }],
    },
  ],
  // home (#9577): the add-a-seating estimate under the heatmap.
  [
    /\/api\/v1\/reservations\/metrics\/lost-demand\/what-if\?/,
    {
      venueId: VENUE.id,
      from: DAY,
      to: DAY,
      weekday: 5,
      minute: 19 * 60 + 30,
      outcome: "estimated",
      searches: 6,
      windowStart: 19 * 60,
      windowEnd: 20 * 60,
      minParty: null,
      maxParty: null,
      anyTimeSearches: 4,
      nights: 4,
      perNight: 1.5,
    },
  ],
  [
    /\/public\/v1\/reservations\/manage\?token=/,
    {
      reservation: {
        id: "res_vr_manage",
        date: DAY,
        startTime: at("18:30"),
        endTime: at("20:00"),
        partySize: 4,
        guestName: "Priya Shah",
        guestEmail: "priya@example.com",
        status: "CONFIRMED",
        notes: null,
      },
      venue: { ...VENUE, ianaTimezone: "UTC" },
    },
  ],
  // ManageReservationPage's party-invite card reads its RSVP counts (#8717).
  [
    /\/public\/v1\/reservations\/manage\/invite$/,
    { invited: true, confirmed: 2, declined: 1, partySize: 4 },
  ],
  // The group recognition card reads consent state on mount (#13816).
  [/\/public\/v1\/reservations\/manage\/group-recognition$/, HIDDEN_GROUP_RECOGNITION],
  // The guest menu pages (#15335): two active menus to choose from, and one with every item
  // state. mockApi's store starts empty, which measured "Menu not found" instead of a menu.
  [
    /\/public\/v1\/venues\/[^/?]+\/menus$/,
    [
      { ...MENU_SUMMARY, description: "Served nightly from 17:00" },
      { ...MENU_SUMMARY, id: "menu_vr_2", name: "Dessert", slug: "dessert", displayOrder: 1 },
    ],
  ],
  [
    /\/public\/v1\/venues\/[^/?]+\/menus\/[^/?]+$/,
    {
      ...MENU_SUMMARY,
      currencyCode: "USD",
      sections: [
        {
          id: "sec_vr_1",
          name: "Mains",
          displayOrder: 0,
          items: [
            {
              id: "item_vr_1",
              name: "Slow-roasted chicken with preserved lemon and green olives",
              description: "Half a bird, brined overnight, with bread salad and pan juices",
              priceCents: 12_400,
              status: "AVAILABLE",
              displayOrder: 0,
            },
            {
              id: "item_vr_2",
              name: "Grilled bream",
              description: null,
              priceCents: 3200,
              status: "SOLD_OUT",
              displayOrder: 1,
            },
          ],
        },
      ],
    },
  ],
  // `/feedback/:token` (#13816): an unsubmitted feedback form.
  [
    /\/public\/v1\/feedback\/[^/?]+$/,
    { venueName: VENUE.name, venueSlug: VENUE.slug, visitDate: DAY, submitted: false },
  ],
  // ManageReservationPage's AI assistant card reads active guest agent tokens (#13695).
  [/\/public\/manage\/[^/]+\/agent-tokens$/, []],
  // `/i/:token`. Not api-mocks' mockPublicInvite: that dates the invite on the runner's real day.
  [
    /\/public\/v1\/invites\/[^/?]+$/,
    {
      venue: { name: VENUE.name, slug: VENUE.slug },
      date: DAY,
      time: "19:00",
      partySize: 4,
      rsvps: [{ firstName: "Sam", status: "IN" }],
      status: "CONFIRMED",
    },
  ],
  // `/p/:token` (#11813): a sent Big Table proposal for one table, no floor plan canvas.
  [
    /\/public\/v1\/proposals\/[^/?]+$/,
    {
      venue: { name: VENUE.name, slug: VENUE.slug, currencyCode: "USD" },
      date: DAY,
      status: "SENT",
      seatCount: 8,
      pricePerHeadCents: 9500,
      minimumSpendCents: null,
      depositCents: 20000,
      arrangement: { tableIds: ["tbl_vr_proposal"] },
      floorPlan: null,
      tables: [
        {
          id: "tbl_vr_proposal",
          name: "Table 12",
          capacity: 8,
          floorPlanId: null,
          shapeMetadata: null,
        },
      ],
    },
  ],
];

/**
 * The availability trace the explain page renders (shape per availability-explain-day.spec.ts):
 * one bookable time, one removed by pacing, one with no free table.
 */
function explainTrace(serviceDate: string, partySize: number) {
  const at = (minute: number, rest: Record<string, unknown> = {}) => ({
    serviceId: "vs-dinner",
    serviceName: "Dinner",
    minute,
    time: `${Math.floor(minute / 60)}:00`,
    startsAt: null,
    outcome: "bookable",
    ...rest,
  });
  return {
    serviceDate,
    partySize,
    channel: "online",
    basis: "current_rules",
    day: {
      serviceDate,
      scheduleId: "regular",
      services: [],
      closures: [],
      bookingOpen: { online: true, phone: true, waitlist: false },
      explanation: [],
    },
    times: [
      at(1020),
      at(1140, {
        outcome: "removed",
        reason: {
          code: "pacing",
          scope: "venue",
          limit: 3,
          windowMinutes: 15,
          covers: 3,
          partySize,
        },
      }),
      at(1200, { outcome: "removed", reason: { code: "no_free_table", suitableTables: 4 } }),
    ],
  };
}

const RESERVATIONS_LIST = new URL("fixtures/reservations-list.json", import.meta.url);

/**
 * The shared reservations fixture, re-dated onto FIXED_NOW's day at its own
 * wall clock (the browser is pinned to UTC). Overrides mockApi's list, which
 * dates it on the runner's real day and so leaves the fixed-clock grid empty.
 */
function reservationsOnFixedDay(): object {
  const fixture = JSON.parse(readFileSync(RESERVATIONS_LIST, "utf8")) as {
    data: Array<Record<string, unknown>>;
  };
  const wallClock = (iso: unknown) => at(String(iso).slice(11, 16));
  return {
    ...fixture,
    data: fixture.data.map((r) => ({
      ...r,
      date: DAY,
      startTime: wallClock(r.startTime),
      endTime: wallClock(r.endTime),
    })),
  };
}

/**
 * Designed redirects: for an operational venue (what mockApi serves)
 * DashboardLayout sends the index route to `timeline`. Any landing not named
 * here, or not the requested route, fails the row.
 */
const LANDS_ON: Record<string, string> = { "/": "timeline" };

/**
 * The shared one-schedule config plus the alternate schedule route-fixtures.json names for
 * `availability/seasonal/:scheduleId` (#10235): same shape as the seasonal editor spec's Weeknights.
 */
function seasonalConfigFixture() {
  const demo = buildAvailabilityConfigFixture();
  const config = demo.config;
  return {
    ...demo,
    config: {
      ...config,
      weeklySchedules: [
        ...config.weeklySchedules,
        { id: "sch_e2e_1", name: "Summer", isDefault: false },
      ],
      weeklyScheduleServices: [
        ...config.weeklyScheduleServices,
        ...config.weeklyScheduleServices
          .filter((s) => [1, 2, 3, 4].includes(s.weekday))
          .map((s) => ({
            ...s,
            id: `${s.id}-sch_e2e_1`,
            weeklyScheduleId: "sch_e2e_1",
          })),
      ],
    },
  };
}

/**
 * The shared one-schedule config plus a closed exception and a different-hours exception for
 * `availability/special-dates` (#10260): with no date exceptions the page baselines its empty state.
 * Fixed dates after FIXED_NOW's day, so both rows are upcoming on every run.
 */
function specialDatesConfigFixture() {
  const demo = buildAvailabilityConfigFixture();
  return {
    ...demo,
    config: {
      ...demo.config,
      dateExceptions: [
        {
          id: "de-e2e-closure",
          kind: "closed" as const,
          startsOn: "2026-07-04",
          endsOn: "2026-07-04",
          source: "manual" as const,
        },
        {
          id: "de-e2e-special-hours",
          kind: "different_hours" as const,
          startsOn: "2026-12-24",
          endsOn: "2026-12-24",
          source: "manual" as const,
          services: {
            version: 1 as const,
            services: [
              {
                venueServiceId: "vs-dinner",
                opensAt: 960,
                lastSeatingAt: 1140,
                closesAt: 1200,
                seating: { version: 1 as const, interval: 15 },
                bookingTypes: ["online" as const, "phone" as const],
              },
            ],
          },
        },
      ],
    },
  };
}

/**
 * Stands in for js.stripe.com: the page calls this instead of Stripe, and gets a card field as
 * tall as the real one's three rows. Only what `<Elements>` and `<PaymentElement>` touch.
 */
const STRIPE_STUB = `window.Stripe = () => {
  const element = {
    mount(target) {
      const field = document.createElement("div");
      field.dataset.testid = "stripe-stub-field";
      field.style.blockSize = "230px";
      (typeof target === "string" ? document.querySelector(target) : target).append(field);
    },
    on() { return element; },
    off() { return element; },
    update() {},
    destroy() {},
    unmount() {},
  };
  const elements = { create: () => element, getElement: () => element, update() {} };
  const refuse = () => Promise.reject(new Error("no payments in the layout audit"));
  return {
    elements: () => elements,
    createToken: refuse,
    createPaymentMethod: refuse,
    confirmCardPayment: refuse,
    confirmPayment: refuse,
    _registerWrapper() {},
    registerAppInfo() {},
  };
};`;

/** A live hold at a venue that takes a deposit, so checkout shows its payment step (#15365). */
async function mockDepositCheckout(page: Page): Promise<void> {
  await page.route(/\/public\/v1\/venues\/[^/?]+$/, (r) =>
    r.fulfill({ status: 200, json: { data: buildDepositEnabledPublicVenueConfigFixture() } })
  );
  await page.route(/\/public\/v1\/venues\/[^/]+\/holds\/[^/?]+$/, (r) =>
    r.fulfill({
      status: 200,
      json: {
        data: {
          id: "hold_e2e_1",
          venueId: "ven_e2e_001",
          tableId: "tbl_e2e_001",
          date: DAY,
          startTime: at("18:30"),
          endTime: at("20:00"),
          partySize: 4,
          sessionId: "sess_e2e_1",
          expiresAt: at("17:40"),
          createdAt: at("17:29"),
          // On record already, so checkout goes straight to payment.
          guestContactMissing: { email: false, phone: false },
        },
      },
    })
  );
  await page.route(/\/public\/v1\/venues\/[^/]+\/deposits\/payment-intent$/, (r) =>
    r.fulfill({
      status: 201,
      json: {
        data: {
          clientSecret: "pi_audit_secret_audit",
          intentType: "payment",
          depositId: "dep_audit",
          amountCents: 5000,
          currency: "usd",
        },
      },
    })
  );
  await page.route(/^https:\/\/[^/]*stripe\.(com|network)\//, (r) =>
    new URL(r.request().url()).hostname === "js.stripe.com"
      ? r.fulfill({ status: 200, contentType: "text/javascript", body: STRIPE_STUB })
      : r.abort()
  );
}

/** A route whose populated state needs a query string the ledger path lacks. */
const QUERY: Record<string, string> = { "reservations/manage": "?token=vr-manage-token" };

const test = base.extend<{ unmockedApi: string[] }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright's fixture signature
  unmockedApi: async ({}, use) => {
    await use([]);
  },
  // Overriding `page` runs before `mockedPage` (which depends on it) calls
  // mockApi, so this route is the lowest-priority handler: only a request
  // every mock declined or fell back from reaches it.
  page: async ({ page, unmockedApi }, use) => {
    // mockedPage navigates once while building the fixture, before this test
    // body runs. That load must already be on FIXED_NOW: the init script pins
    // expires_at an hour after FIXED_NOW, and a wall clock months later makes
    // the session look more than a day stale. The gate then shows the signed-out
    // landing and drops the stored user, so every staff page screenshots Sign In.
    await page.clock.setFixedTime(FIXED_NOW);
    await page.route(isAppApi, (route) => {
      const url = new URL(route.request().url());
      unmockedApi.push(`${route.request().method()} ${url.pathname}${url.search}`);
      return route.fulfill({ status: 599, contentType: "text/plain", body: "unmocked" });
    });
    await page.route(isFontRequest, (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === "fonts.googleapis.com") {
        return route.fulfill({ status: 200, contentType: "text/css", body: FONT_CSS });
      }
      const font = FONT_FILES[url.pathname.split("/").pop() ?? ""];
      if (font !== undefined) {
        return route.fulfill({ status: 200, contentType: "font/woff2", body: font });
      }
      unmockedApi.push(`${route.request().method()} ${url.host}${url.pathname}`);
      return route.fulfill({ status: 599, contentType: "text/plain", body: "unmocked" });
    });
    // The claims too: ProfilePage counts the session down from `profile.exp`.
    await page.addInitScript(
      (iat) => {
        const exp = iat + 3600;
        for (const key of Object.keys(localStorage)) {
          if (!key.startsWith("oidc.user:")) continue;
          const user = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
          const profile = { ...(user.profile as object), iat, exp };
          localStorage.setItem(key, JSON.stringify({ ...user, expires_at: exp, profile }));
        }
      },
      Math.floor(FIXED_NOW.getTime() / 1000)
    );
    await page.addInitScript(() => {
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        // A regex, not a quoted path: check-ai-antipatterns.mjs counts /api/ route literals.
        if (!/\/api\/v1\/events\/stream(\?|$)/.test(url)) return realFetch(input, init);
        const frame = 'event: connected\ndata: {"message":"Connected to event stream"}\n\n';
        const body = new ReadableStream<Uint8Array>({
          start: (controller) => controller.enqueue(new TextEncoder().encode(frame)),
        });
        return Promise.resolve(
          new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } })
        );
      };
    });
    if (STRESS) await page.addInitScript(installStressData, STRESS_ROWS);
    await use(page);
  },
});

interface LedgerRow {
  route: string;
  app: string;
  kind: string;
}

const fixtures: Record<string, Record<string, string>> = JSON.parse(readFileSync(FIXTURES, "utf8"));

const pages = readFileSync(LEDGER, "utf8")
  .split("\n")
  .filter((line) => line.trim() !== "")
  .map((line) => JSON.parse(line) as LedgerRow)
  .filter((row) => row.app === APP && row.kind === "page");

/**
 * The ledger's path rule (scripts/ui-quality/ledger-audit.mjs `resolvePath`),
 * made relative so it resolves under the `/hospitality/` baseURL.
 */
function pathOf(route: string): string | null {
  const path =
    route.includes(":") || route.includes("*")
      ? (fixtures[APP]?.[route] ?? null)
      : route === "/"
        ? "/"
        : `/${route}`;
  return path === null ? null : path.replace(/^\//, "");
}

const slug = (route: string) => (route === "/" ? "home" : route.replace(/\W+/g, "_"));

for (const { route } of pages) {
  for (const { width, height } of [...VIEWPORTS, ...(EXTRA_VIEWPORTS[route] ?? [])]) {
    test(`${route} @ ${width}x${height}`, async ({ mockedPage: page, unmockedApi }, testInfo) => {
      // Widths up to 1024 are touch devices; 1440 is a mouse desktop (ADR-055).
      testInfo.skip(
        (testInfo.project.name === "touch") !== width <= TOUCH_MAX_WIDTH,
        "other pointer project"
      );
      const path = pathOf(route);
      expect(path, `${route} has no fixture in route-fixtures.json`).not.toBeNull();
      for (const [pattern, data] of VISUAL_ROUTES) {
        await page.route(pattern, (r) => r.fulfill({ status: 200, json: { data } }));
      }
      const reservations = reservationsOnFixedDay();
      await page.route(/\/api\/v1\/reservations\?/, (r) =>
        r.fulfill({ status: 200, json: reservations })
      );
      // mockApi stamps deposits and re-dates the availability slots on the runner's real
      // clock (Node-side, so page.clock never reaches them); pin both to FIXED_NOW.
      const deposits = buildDepositsFixture(FIXED_NOW);
      await page.route(/\/api\/v1\/deposits\?/, (r) =>
        r.fulfill({ status: 200, json: { data: deposits } })
      );
      const slots = buildSlotsBody(FIXED_NOW);
      await page.route(
        /\/(api\/v1\/availability\/[^/?]+(\?|$)|public\/v1\/venues\/[^/]+\/availability)/,
        (r) => r.fulfill({ status: 200, contentType: "application/json", body: slots })
      );
      // availability/explain (#10047) reads the engine's trace for whatever date and party the
      // address names; answer from the request so no pair is hard-coded.
      await page.route(/\/api\/v1\/venues\/[^/?]+\/availability\/trace\?/, (r) => {
        const params = new URL(r.request().url()).searchParams;
        const serviceDate = params.get("date") ?? DAY;
        const partySize = Number(params.get("partySize") ?? 2);
        return r.fulfill({
          status: 200,
          json: { data: explainTrace(serviceDate, partySize) },
        });
      });
      // The walkthrough (#10474) replays one request through the gates; answer from the address.
      await mockWalk(page, DAY);
      if (route === CHECKOUT) await mockDepositCheckout(page);
      if (route === "availability/seasonal/:scheduleId") {
        // The edit form only renders for a schedule the venue's config holds (#10235); the
        // shared one-schedule config would baseline "These seasonal hours are no longer there".
        const seasonal = seasonalConfigFixture();
        await page.route(/\/api\/v1\/venues\/[^/?]+\/availability\/v2\/config$/, (r) =>
          r.request().method() === "GET"
            ? r.fulfill({ status: 200, json: { data: seasonal } })
            : r.fallback()
        );
      }
      if (route === "availability/special-dates") {
        // The list only renders for a venue with date exceptions (#10260); scoped to this route, so
        // every other Availability capture keeps the shared config.
        const specialDates = specialDatesConfigFixture();
        await page.route(/\/api\/v1\/venues\/[^/?]+\/availability\/v2\/config$/, (r) =>
          r.request().method() === "GET"
            ? r.fulfill({ status: 200, json: { data: specialDates } })
            : r.fallback()
        );
      }
      if (route === "admin") {
        // RequireAdmin reads the `admin` permission off the OIDC profile.
        await page.addInitScript(() => {
          for (const key of Object.keys(localStorage)) {
            if (!key.startsWith("oidc.user:")) continue;
            const user = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
            const profile = { ...(user.profile as object), permissions: ["admin"] };
            localStorage.setItem(key, JSON.stringify({ ...user, profile }));
          }
        });
      }
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.clock.setFixedTime(
        route === "reservations/manage" ? MANAGE_STANDARD_LAYOUT_NOW : FIXED_NOW
      );
      await page.goto(`${path ?? ""}${QUERY[route] ?? ""}`);
      await page.waitForLoadState("networkidle");
      // Before the unmocked check: a font file with no frozen copy must be on the list by then.
      await page.evaluate(() => document.fonts.ready);
      if (route === CHECKOUT) {
        await expect(
          page.getByTestId("card-details-element").getByTestId("stripe-stub-field")
        ).toBeVisible();
      }
      const landing = LANDS_ON[route] ?? path ?? "";
      const requested = new URL(landing, test.info().project.use.baseURL).pathname;
      const trim = (p: string) => p.replace(/\/$/, "");
      await expect(page, `${route} redirected away from ${requested}`).toHaveURL(
        (url) => trim(url.pathname) === trim(requested)
      );
      // react-router's error boundary is a page too; it must never become a baseline.
      await expect(page.getByText("Unexpected Application Error")).toHaveCount(0);
      expect(unmockedApi, `${route} reached API requests no mock answered`).toEqual([]);
      // A fullPage capture is as tall as the document but paints only what the viewport can show.
      // When html/body are overflow:hidden and the content is taller, the lower part is blank in
      // the baseline AND unreachable for a real guest (#8835).
      const clipped = await page.evaluate(() => {
        const root = document.documentElement;
        const viewportOverflow = (el: Element) => getComputedStyle(el).overflowY;
        // The viewport takes its overflow from html, or from body when html's is `visible`.
        const effective =
          viewportOverflow(root) === "visible"
            ? viewportOverflow(document.body)
            : viewportOverflow(root);
        const overflows = root.scrollHeight > window.innerHeight;
        return overflows && (effective === "hidden" || effective === "clip")
          ? { scrollHeight: root.scrollHeight, innerHeight: window.innerHeight, effective }
          : null;
      });
      expect(
        clipped,
        `${route} is taller than the viewport but the document cannot scroll: the bottom of a fullPage capture is blank`
      ).toBeNull();
      await page.screenshot({ path: `${OUT}/${slug(route)}@${width}.png`, fullPage: true });
      const findings = await page.evaluate(RESPONSIVE_PROBE);
      // The probe ran in the page and measured something; an empty result would hide every defect.
      expect(findings.interactiveCount, `${route} measured no controls`).toBeGreaterThan(0);
      writeFileSync(
        `${OUT}/${slug(route)}@${width}.json`,
        JSON.stringify({ route, width, ...findings })
      );
    });
  }
}
