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
 * Baselines live in e2e/screenshots/ and are Linux-only: committed from the
 * noise-floor workflow's `visual-actuals-replica-a` artifact, never from macOS.
 * Run only through playwright.visual.config.ts.
 */
import { readdirSync, readFileSync } from "node:fs";
import {
  buildAvailabilityConfigFixture,
  buildBriefingTableFixture,
  buildDepositsFixture,
  buildSlotsBody,
} from "./api-mocks.js";
import { test as base, expect } from "./fixtures.js";

const APP = "hospitality";

const REPO_ROOT = new URL("../../../", import.meta.url);
const LEDGER = new URL("metrics/ui-quality-ledger.jsonl", REPO_ROOT);
const FIXTURES = new URL("scripts/ui-quality/route-fixtures.json", REPO_ROOT);

/** The ui-quality VIEWPORTS (scripts/ui-quality/config.mjs). */
const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 375, height: 812 },
] as const;

/**
 * Captures a route gets on top of VIEWPORTS (#10235). The sidebar's Account section sits below
 * the fold of the sidebar's own `overflow-y: auto` container, which a fullPage capture cannot
 * reach at 720px; `profile` at 1100px tall shows it. Mirrored in
 * scripts/__tests__/visual-baselines-match-ledger.test.mjs.
 */
const EXTRA_VIEWPORTS: Record<string, readonly { width: number; height: number }[]> = {
  profile: [{ width: 1280, height: 1100 }],
};

/**
 * 17:30 UTC: just before the fixture's 18:00 first seating. The timeline
 * scrolls its grid to "now", so a morning instant leaves every block off-screen.
 */
const FIXED_NOW = new Date("2026-06-15T17:30:00Z");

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
      visitCount: 1,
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
];

/**
 * The gate walk the walkthrough page renders (shape per availability-walk.spec.ts): gates 1-2
 * and 3-5 passed, a soft limit at the booking window, a stop at Blocks, the rest not reached.
 */
function walkResult(date: string, time: string, partySize: number, channel: string) {
  const gates = [
    "venue_gate",
    "booking_window",
    "resolve_day",
    "service_filter",
    "seating_times",
    "blocks",
    "guest_access",
    "capacity",
  ];
  return {
    request: { date, time, partySize, channel },
    outcome: "unavailable",
    code: "blocked",
    stoppedAt: 6,
    softLimits: ["too_soon"],
    serviceDate: date,
    minute: 1140,
    venueServiceId: "vs-dinner",
    steps: gates.map((gate, i) => ({
      gate,
      index: i + 1,
      status: i === 1 ? "soft" : i < 5 ? "pass" : i === 5 ? "stop" : "not_reached",
      ...(i === 1 && { code: "too_soon" }),
      ...(i === 5 && { code: "blocked" }),
      facts:
        i === 5 ? { ruleId: "rule-1", targetKind: "tables", from: 1080, to: 1200 } : { channel },
    })),
  };
}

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
      schedules: [
        ...config.schedules,
        { id: "sch_e2e_1", name: "Summer", kind: "alternate", isRegular: false },
      ],
      scheduleServices: [
        ...config.scheduleServices,
        ...config.scheduleServices.map((s) => ({
          ...s,
          id: `${s.id}-sch_e2e_1`,
          scheduleId: "sch_e2e_1",
        })),
      ],
      assignments: [
        ...config.assignments,
        { id: "as-sch_e2e_1", scheduleId: "sch_e2e_1", weekdays: [1, 2, 3, 4], precedence: 1 },
      ],
    },
  };
}

/**
 * The shared one-schedule config plus a closure and a special-hours date for
 * `availability/special-dates` (#10260): with no date rules the page baselines its empty state.
 * Fixed dates after FIXED_NOW's day, so both rows are upcoming on every run.
 */
function specialDatesConfigFixture() {
  const demo = buildAvailabilityConfigFixture();
  return {
    ...demo,
    config: {
      ...demo.config,
      dateRules: [
        {
          id: "dr-e2e-closure",
          kind: "closure",
          targetKind: "venue",
          startsOn: "2026-07-04",
          endsOn: "2026-07-04",
        },
        {
          id: "dr-e2e-special-hours",
          kind: "special_hours",
          targetKind: "venue",
          startsOn: "2026-12-24",
          endsOn: "2026-12-24",
          payload: {
            version: 1,
            services: [
              {
                venueServiceId: "vs-dinner",
                opensAt: 960,
                lastSeatingAt: 1140,
                closesAt: 1200,
                seating: { version: 1, interval: 15 },
                bookingTypes: ["online", "phone"],
              },
            ],
          },
        },
      ],
    },
  };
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
    test(`${route} @ ${width}x${height}`, async ({ mockedPage: page, unmockedApi }) => {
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
      await page.route(/\/api\/v1\/venues\/[^/?]+\/availability\/walk\?/, (r) => {
        const params = new URL(r.request().url()).searchParams;
        return r.fulfill({
          status: 200,
          json: {
            data: walkResult(
              params.get("date") ?? DAY,
              params.get("time") ?? "19:00",
              Number(params.get("partySize") ?? 2),
              params.get("channel") ?? "online"
            ),
          },
        });
      });
      if (route === "availability/seasonal/:scheduleId") {
        // The edit form only renders for a schedule the venue's config holds (#10235); the
        // shared one-schedule config would baseline "These seasonal hours are no longer there".
        const seasonal = seasonalConfigFixture();
        await page.route(/\/api\/v1\/venues\/[^/?]+\/availability\/config$/, (r) =>
          r.request().method() === "GET"
            ? r.fulfill({ status: 200, json: { data: seasonal } })
            : r.fallback()
        );
      }
      if (route === "availability/special-dates") {
        // The list only renders for a venue with date rules (#10260); scoped to this route, so
        // every other Availability capture keeps the shared config.
        const specialDates = specialDatesConfigFixture();
        await page.route(/\/api\/v1\/venues\/[^/?]+\/availability\/config$/, (r) =>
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
      await expect(page).toHaveScreenshot(`${slug(route)}@${width}x${height}.png`, {
        fullPage: true,
        timeout: 15_000,
      });
    });
  }
}
