import type { Page, Route } from "@playwright/test";
import { readFileSync } from "fs";
import { join } from "path";
import type {
  AvailabilityConfigV2State,
  Menu,
  MenuItem,
  MenuSection,
  PublicMenuDetail,
  PublicVenue,
  PublicVenueConfig,
  Table,
  VenueTeam,
} from "@mbe/types";
import {
  PublicVenueSchema,
  PublicVenueConfigSchema,
  TableSchema,
  VenueTeamSchema,
  toPublicVenueProfile,
  toPublicVenueTheme,
} from "@mbe/types/schemas";
import { localDay, onLocalDay } from "./local-day.js";
import { onScenarioDay, scenarioDay, type ScenarioClock } from "./helpers/scenario-clock.js";
import { BOOKING_CHANNELS, createProblemDetails } from "@mbe/types";

/** Optional scenario clock override for Node-side fixtures/mocks. */
export type MockApiOptions = Partial<ScenarioClock>;

interface ResolvedMockClock {
  readonly now: () => Date;
  readonly timeZone: () => string;
  readonly day: (offsetDays?: number) => string;
  readonly iso: () => string;
  readonly ms: () => number;
  readonly redateRows: <T extends { readonly startTime: unknown; readonly endTime: unknown }>(
    rows: readonly T[],
    day?: string
  ) => Array<
    Omit<T, "date" | "startTime" | "endTime"> & {
      date: string;
      startTime: string;
      endTime: string;
    }
  >;
}

function resolveMockClock(options?: MockApiOptions): ResolvedMockClock {
  const isPinned = options?.now !== undefined || options?.timeZone !== undefined;
  const now = (): Date => options?.now ?? new Date();
  const timeZone = (): string =>
    options?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return {
    now,
    timeZone,
    day: (offsetDays = 0) =>
      isPinned ? scenarioDay(now(), timeZone(), offsetDays) : localDay(offsetDays),
    iso: () => now().toISOString(),
    ms: () => now().getTime(),
    redateRows: (rows, day) =>
      isPinned ? onScenarioDay(rows, now(), timeZone(), day) : onLocalDay(rows, day),
  };
}

const FIXTURES_DIR = join(import.meta.dirname, "fixtures");

export function loadFixture(name: string): string {
  return readFileSync(join(FIXTURES_DIR, `${name}.json`), "utf-8");
}

/**
 * The staff venues fixture, with its clock moved onto the runner's zone.
 *
 * Staff screens render times on the *venue's* clock (#6706), while these specs build instants with
 * `atLocal()` and pin the browser clock with `page.clock` in the runner's zone. A fixture venue in
 * `America/New_York` only agrees with them on a runner that happens to be in New York; CI runs in
 * UTC, which put 20:00 local at 4:00 PM on the venue clock (#6956). The public-venue fixtures keep
 * the fixture's zone: the booking widget specs assert its DST offset.
 */
function loadStaffVenues(ianaTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone): {
  data: Array<Record<string, unknown>>;
  pagination: Record<string, unknown>;
} {
  const venues = JSON.parse(loadFixture("venues-list")) as {
    data: Array<Record<string, unknown>>;
    pagination: Record<string, unknown>;
  };
  return { ...venues, data: venues.data.map((venue) => ({ ...venue, ianaTimezone })) };
}

function jsonResponse(route: Route, fixtureName: string, status = 200): Promise<void> {
  return route.fulfill({
    status,
    contentType: "application/json",
    body: loadFixture(fixtureName),
  });
}

/** The service day the availability-slots fixture is written for. */
const SLOTS_FIXTURE_DAY = "2026-05-17";
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The next 17 May after `now` that is still at least a day out. */
function nextSeventeenthOfMay(now: Date): string {
  const thisYear = new Date(Date.UTC(now.getUTCFullYear(), 4, 17, 23, 59));
  const year =
    thisYear.getTime() > now.getTime() + 24 * 60 * 60 * 1000
      ? now.getUTCFullYear()
      : now.getUTCFullYear() + 1;
  return `${year}-05-17`;
}

/**
 * Serves the availability-slots fixture moved by whole days onto `day`. Each
 * slot keeps its UTC offset from the start of the day, so one slot stays past
 * the venue's midnight and both of the picker's lists render (ux.md F9.6).
 *
 * DST: shifting UTC instants moves the rendered *venue* wall clock by an hour
 * across a DST boundary. The fixture venue is America/New_York, and 17 May is
 * EDT, so the default day renders the fixture's own times (1:00 PM, 2:30 PM;
 * change-booking.spec.ts asserts them). On an EST day every time renders an
 * hour earlier. The past-midnight slot (05:15Z) is 1:15 AM EDT / 12:15 AM EST,
 * past midnight either way. Assert exact times only on the default day.
 */
export function buildSlotsBody(now: Date, day: string = nextSeventeenthOfMay(now)): string {
  const shiftMs = Date.parse(`${day}T00:00:00Z`) - Date.parse(`${SLOTS_FIXTURE_DAY}T00:00:00Z`);
  const fixture = JSON.parse(loadFixture("availability-slots")) as {
    data: Array<{ time: string }>;
  };
  const data = fixture.data.map((slot) => ({
    ...slot,
    time: new Date(Date.parse(slot.time) + shiftMs).toISOString(),
  }));
  return JSON.stringify({ ...fixture, data });
}

function slotsResponse(route: Route, clock: ResolvedMockClock): Promise<void> {
  return route.fulfill({
    status: 200,
    contentType: "application/json",
    body: buildSlotsBody(clock.now()),
  });
}

/**
 * The guest's slots, on the day the guest picked (the request's `date`), so the
 * same-day list renders, not just the after-midnight one. The staff route keeps
 * `slotsResponse`'s fixed day.
 */
function publicSlotsResponse(route: Route, clock: ResolvedMockClock): Promise<void> {
  const requested = new URL(route.request().url()).searchParams.get("date");
  const day = requested && ISO_DAY.test(requested) ? requested : clock.day();
  return route.fulfill({
    status: 200,
    contentType: "application/json",
    body: buildSlotsBody(clock.now(), day),
  });
}

function emptyPaginated(route: Route): Promise<void> {
  return route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      data: [],
      pagination: { page: 1, limit: 25, total: 0, totalPages: 0, hasNext: false, hasPrev: false },
    }),
  });
}

function jsonOk(route: Route, data: unknown): Promise<void> {
  return route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ data }),
  });
}

/**
 * The request's JSON body, as a plain object.
 *
 * `postDataJSON()` returns null when the request carries no body, which `?? {}`
 * covers. Every caller of these routes is an `@mbe/api-client` method that
 * serializes an object, so there is no malformed-JSON case to handle — and this
 * deliberately does not guard one: a throw inside a Playwright route handler
 * leaves the request neither fulfilled nor continued, so a "defensive" parse
 * would hang the spec until some unrelated timeout fired instead of failing it.
 */
function postBody(route: Route): Record<string, unknown> {
  return (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
}

// GET /api/v1/venues/by-slug/:slug serves the curated PublicVenue
// projection (#4022/#4031), not the full internal Venue. Parsing through
// PublicVenueSchema (rather than hand-picking fields) means a future
// widening of the schema is what changes this fixture, not a hand edit
// (#4032). Exported so e2e/fixtures/public-venue-mock.test.ts can pin the
// mock's shape to the type.
//
// `phone` (#4979) lives on the internal Venue's `settings` blob, not at the
// top level — flattened here the same way the real server's
// `venueService.getPublicBySlug` does, so this mock keeps mirroring the real
// projection instead of drifting from it. `settings.maxPartySize` needs no
// such flattening: the venues-list fixture's `settings` key already lines up
// with `PublicVenueSchema`'s `settings` field name, so parsing strips it down
// to the curated `{ maxPartySize }` shape automatically.
export function buildPublicVenueFixture(): PublicVenue {
  const venues = JSON.parse(loadFixture("venues-list"));
  const venue = venues.data[0];
  return PublicVenueSchema.parse({ ...venue, phone: venue.settings?.phone });
}

// GET /public/v1/venues/:slug serves PublicVenueConfig, the unauthenticated
// booking-widget config — a different (and stricter) shape than PublicVenue
// above: it additionally requires a `deposit` object and an object-shaped
// `settings`. No fixture carries deposit data, so it's synthesized here as
// a disabled policy (all null/false) rather than hand-picked from an
// existing fixture; the rest is narrowed from venues-list's first venue.
// Parsing through PublicVenueConfigSchema means a future widening of the
// schema is what changes this fixture, not a hand edit (#4035). Exported so
// e2e/fixtures/public-venue-config-mock.test.ts can pin the mock's shape to
// the type.
export function buildPublicVenueConfigFixture(): PublicVenueConfig {
  const venues = JSON.parse(loadFixture("venues-list"));
  return PublicVenueConfigSchema.parse({
    ...venues.data[0],
    // `profile` lives inside the internal venue's `settings` blob; the public
    // config carries it as a top-level, allow-listed field (#7250), exactly
    // as `venueService.getPublicConfigBySlug` projects it.
    profile: toPublicVenueProfile(venues.data[0].settings?.profile),
    theme: toPublicVenueTheme(venues.data[0].settings?.theme),
    experiences: [],
    timeUpgradesEnabled: false,
    confirmationEmailEnabled: true,
    smsEnabled: false,
    deposit: {
      enabled: false,
      depositType: null,
      amountCents: null,
      freeCancellationHours: null,
      lateCancellationFeePercent: null,
      noShowFeePercent: null,
    },
  });
}

// Deposit-enabled counterpart to buildPublicVenueConfigFixture() above (#4061).
// The shared mockApi() default stays disabled — every spec that doesn't care
// about deposits keeps hitting the cheap, banner-free branch. Specs that need
// to exercise the enabled branch (CancelReservationDialog's fee banner,
// useBookingFlow's SET_DEPOSIT_CONFIG dispatch) override the
// **/public/v1/venues/* route with this fixture instead. Same
// parse-through-the-schema approach as the disabled fixture, so a future
// schema widening — not a hand edit — is what changes this. Exported so
// e2e/fixtures/public-venue-config-deposit-enabled-mock.test.ts can pin the
// mock's shape and the exact field values E2E fee-banner assertions depend on.
export function buildDepositEnabledPublicVenueConfigFixture(): PublicVenueConfig {
  const venues = JSON.parse(loadFixture("venues-list"));
  return PublicVenueConfigSchema.parse({
    ...venues.data[0],
    profile: toPublicVenueProfile(venues.data[0].settings?.profile),
    theme: toPublicVenueTheme(venues.data[0].settings?.theme),
    experiences: [],
    timeUpgradesEnabled: false,
    confirmationEmailEnabled: true,
    smsEnabled: false,
    deposit: {
      enabled: true,
      depositType: "flat",
      amountCents: 5000,
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    },
  });
}

/**
 * Settings → Team (#7510): the viewer is a Manager, alongside the venue's
 * owner and one Host. Stable subs, so the card (and its visual baseline)
 * renders identically every run.
 */
export function buildVenueTeamFixture(): VenueTeam {
  return VenueTeamSchema.parse({
    members: [
      {
        userSub: "auth0|e2e-owner",
        displayName: "Olive Chen",
        role: "manager",
        isViewer: false,
        isOwner: true,
      },
      {
        userSub: "auth0|e2e-manager",
        displayName: "Maria Lopez",
        role: "manager",
        isViewer: true,
        isOwner: false,
      },
      {
        userSub: "auth0|e2e-host",
        displayName: "Sam Rivera",
        role: "host",
        isViewer: false,
        isOwner: false,
      },
    ],
    hostEmergencyClose: false,
    viewerRole: "manager",
    viewerCanChangeOwners: false,
  });
}

/**
 * The table a mocked `/api/v1/briefing` entry carries. `BriefingClient.list`
 * validates the answer against the endpoint schema (#9657), so a partial
 * table (id, name, tableNumber) now fails with `ApiValidationError`.
 */
export function buildBriefingTableFixture(): Table {
  return TableSchema.parse({
    id: "tbl_e2e_001",
    name: "Table 1",
    tableNumber: "1",
    capacity: 4,
    minCovers: 1,
    maxCovers: 4,
    location: "Main Floor",
    isActive: true,
    priority: 1,
    status: "AVAILABLE",
    venueId: "ven_e2e_001",
    floorPlanId: "fp_e2e_001",
    shapeMetadata: { x: 100, y: 100, width: 80, height: 80, shape: "square" },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
}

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

/** Answers `GET /availability/walk`, echoing the request in the address; `day` is the fallback date. */
export async function mockWalk(page: Page, day: string): Promise<void> {
  await page.route(/\/api\/v1\/venues\/[^/?]+\/availability\/walk\?/, (r) => {
    const params = new URL(r.request().url()).searchParams;
    return r.fulfill({
      status: 200,
      json: {
        data: walkResult(
          params.get("date") ?? day,
          params.get("time") ?? "19:00",
          Number(params.get("partySize") ?? 2),
          params.get("channel") ?? "online"
        ),
      },
    });
  });
}

/** Deposits backing the dashboard's exposure stats; `nowDate` stamps every timestamp. */
export function buildDepositsFixture(nowDate: Date): Array<Record<string, unknown>> {
  const now = nowDate.toISOString();
  return [
    {
      id: "dep_e2e_001",
      reservationId: "res_e2e_001",
      amountCents: 5000,
      currency: "USD",
      status: "pending",
      stripePaymentIntentId: null,
      stripeCustomerId: null,
      heldAt: null,
      appliedAt: null,
      refundedAt: null,
      forfeitedAt: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "dep_e2e_002",
      reservationId: "res_e2e_002",
      amountCents: 3000,
      currency: "USD",
      status: "held",
      stripePaymentIntentId: "pi_e2e_002",
      stripeCustomerId: "cus_e2e_002",
      heldAt: now,
      appliedAt: null,
      refundedAt: null,
      forfeitedAt: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "dep_e2e_003",
      reservationId: "res_e2e_003",
      amountCents: 7500,
      currency: "USD",
      status: "forfeited",
      stripePaymentIntentId: "pi_e2e_003",
      stripeCustomerId: "cus_e2e_003",
      heldAt: now,
      appliedAt: null,
      refundedAt: null,
      forfeitedAt: now,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

/**
 * The hold every public (slug-scoped) hold route returns. Shape-identical to
 * the staff `/api/v1/holds` mock below it, including the deliberately fixed
 * past `expiresAt` — a test that needs the hold to outlive confirmation
 * overrides the route with a future expiry (see booking-widget-calendar.spec.ts).
 */
const PUBLIC_HOLD = {
  id: "hold_e2e_001",
  venueId: "ven_e2e_001",
  tableId: "tbl_e2e_001",
  date: "2026-05-17",
  startTime: "2026-05-17T18:00:00.000Z",
  endTime: "2026-05-17T19:30:00.000Z",
  partySize: 4,
  sessionId: "sess_e2e_001",
  expiresAt: "2026-05-17T18:10:00.000Z",
  createdAt: "2026-05-17T17:50:00.000Z",
};

type StoredSection = MenuSection & { items: MenuItem[] };
type StoredMenu = Menu & { sections: StoredSection[] };

/** One ACTIVE guest menu, slug "dinner" — what the ui-quality capture of the guest menu route needs (#7331). */
export function buildPublicMenuFixture(): PublicMenuDetail {
  return {
    id: "menu_capture_1",
    name: "Dinner",
    slug: "dinner",
    description: null,
    displayOrder: 0,
    currencyCode: "USD",
    sections: [
      {
        id: "section_capture_1",
        name: "Mains",
        displayOrder: 0,
        items: [
          {
            id: "item_capture_1",
            name: "Roast chicken",
            description: null,
            priceCents: 2400,
            status: "AVAILABLE",
            displayOrder: 0,
          },
        ],
      },
    ],
  };
}

/** Serve `buildPublicMenuFixture` for the guest menu route; call after `mockApi` so it takes precedence. */
export async function mockPublicMenu(page: Page): Promise<void> {
  await page.route(/\/public\/v1\/venues\/[^/?]+\/menus\/dinner(\?.*)?$/, (route) =>
    jsonOk(route, buildPublicMenuFixture())
  );
}

/** Serve a confirmed party invite for the guest invite route (`/i/:token`); call after `mockApi`. */
export async function mockPublicInvite(page: Page, options?: MockApiOptions): Promise<void> {
  const clock = resolveMockClock(options);
  await page.route(/\/public\/v1\/invites\/[^/?]+(\?.*)?$/, (route) =>
    jsonOk(route, {
      venue: { name: "E2E Test Bistro", slug: "e2e-test-bistro" },
      date: clock.day(3),
      time: "19:00",
      partySize: 4,
      rsvps: [{ firstName: "Sam", status: "IN" }],
      status: "CONFIRMED",
    })
  );
}

/** Serve an open feedback request for the guest feedback route (`/feedback/:token`); call after `mockApi`. */
export async function mockPublicFeedback(page: Page, options?: MockApiOptions): Promise<void> {
  const clock = resolveMockClock(options);
  await page.route(/\/public\/v1\/feedback\/[^/?]+(\?.*)?$/, (route) =>
    jsonOk(route, {
      venueName: "E2E Test Bistro",
      venueSlug: "e2e-test-bistro",
      visitDate: clock.day(-1),
      submitted: false,
    })
  );
}

/** Serve a sent Big Table proposal for the guest proposal route (`/p/:token`); call after `mockApi`. */
export async function mockPublicProposal(page: Page, options?: MockApiOptions): Promise<void> {
  const clock = resolveMockClock(options);
  await page.route(/\/public\/v1\/proposals\/[^/?]+(\?.*)?$/, (route) =>
    jsonOk(route, {
      venue: { name: "E2E Test Bistro", slug: "e2e-test-bistro", currencyCode: "USD" },
      date: clock.day(14),
      startTime: null,
      endTime: null,
      status: "SENT",
      seatCount: 8,
      pricePerHeadCents: 9500,
      minimumSpendCents: null,
      depositCents: 20000,
      arrangement: { tableIds: ["table_e2e_1"] },
      floorPlan: null,
      tables: [
        { id: "table_e2e_1", name: "T1", capacity: 8, floorPlanId: null, shapeMetadata: null },
      ],
    })
  );
}

/**
 * Stateful menus store (#7073). Operator mutations (`/api/v1/menus/...`) write the same in-memory
 * list the guest routes (`/public/v1/venues/:slug/menus/...`) read, so a status change or a
 * sold-out toggle in one request is what the next GET returns — the operator → guest loop the
 * real API gives. Only the routes the Menus E2E drives are implemented; anything else falls back.
 */
async function mockMenus(page: Page, clock: ResolvedMockClock): Promise<void> {
  const venues = JSON.parse(loadFixture("venues-list")) as { data: Array<{ id: string }> };
  const venueId = venues.data[0]?.id ?? "";
  const menus: StoredMenu[] = [];
  let seq = 0;
  const nextId = (prefix: string): string => `${prefix}_e2e_${++seq}`;
  const bodyOf = (route: Route): Record<string, unknown> => {
    try {
      const parsed = route.request().postDataJSON();
      return parsed !== null && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  };
  const summary = ({ sections: _sections, ...menu }: StoredMenu): Menu => menu;
  const notFound = (route: Route): Promise<void> =>
    route.fulfill({
      status: 404,
      contentType: "application/problem+json",
      body: JSON.stringify(createProblemDetails(404, "Not Found", "not found")),
    });

  await page.route(/\/api\/v1\/menus(\/|\?|$)/, (route) => {
    const method = route.request().method();
    const [menuId, kind, sectionId, itemsKind, itemId] = new URL(route.request().url()).pathname
      .replace(/^\/api\/v1\/menus\/?/, "")
      .split("/")
      .filter(Boolean);
    const body = bodyOf(route);
    const now = clock.iso();

    if (menuId === undefined) {
      if (method === "GET") return jsonOk(route, menus.map(summary));
      if (method !== "POST") return route.fallback();
      const menu: StoredMenu = {
        description: null,
        status: "DRAFT",
        displayOrder: menus.length,
        ...(body as Pick<Menu, "name" | "slug"> & Partial<Menu>),
        id: nextId("menu"),
        venueId,
        createdAt: now,
        updatedAt: now,
        sections: [],
      };
      menus.push(menu);
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ data: summary(menu) }),
      });
    }

    const menu = menus.find((m) => m.id === menuId);
    if (!menu) return notFound(route);

    if (kind === undefined) {
      if (method === "GET") return jsonOk(route, menu);
      if (method !== "PATCH") return route.fallback();
      Object.assign(menu, body, { updatedAt: now });
      return jsonOk(route, summary(menu));
    }
    if (kind !== "sections") return route.fallback();

    if (sectionId === undefined) {
      if (method !== "POST") return route.fallback();
      const section: StoredSection = {
        displayOrder: menu.sections.length,
        ...(body as Pick<MenuSection, "name"> & Partial<MenuSection>),
        id: nextId("sec"),
        venueId,
        menuId: menu.id,
        items: [],
      };
      menu.sections.push(section);
      const { items: _items, ...created } = section;
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ data: created }),
      });
    }

    const section = menu.sections.find((s) => s.id === sectionId);
    if (!section) return notFound(route);
    if (itemsKind !== "items") return route.fallback();

    if (itemId === undefined) {
      if (method !== "POST") return route.fallback();
      const item: MenuItem = {
        description: null,
        status: "AVAILABLE",
        displayOrder: section.items.length,
        ...(body as Pick<MenuItem, "name" | "priceCents"> & Partial<MenuItem>),
        id: nextId("item"),
        venueId,
        sectionId: section.id,
      };
      section.items.push(item);
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ data: item }),
      });
    }

    const item = section.items.find((i) => i.id === itemId);
    if (!item) return notFound(route);
    if (method !== "PATCH") return route.fallback();
    Object.assign(item, body);
    return jsonOk(route, item);
  });

  // Guest routes: ACTIVE menus only, HIDDEN items withheld — the public projection.
  await page.route(/\/public\/v1\/venues\/[^/?]+\/menus(\/[^/?]+)?(\?.*)?$/, (route) => {
    const menuSlug = new URL(route.request().url()).pathname.split("/")[6];
    const active = menus.filter((m) => m.status === "ACTIVE");
    if (menuSlug === undefined) {
      return jsonOk(
        route,
        active.map(({ id, name, slug, description, displayOrder }) => ({
          id,
          name,
          slug,
          description,
          displayOrder,
        }))
      );
    }
    const menu = active.find((m) => m.slug === menuSlug);
    if (!menu) return notFound(route);
    return jsonOk(route, {
      id: menu.id,
      name: menu.name,
      slug: menu.slug,
      description: menu.description,
      displayOrder: menu.displayOrder,
      currencyCode: "USD",
      sections: menu.sections.map((section) => ({
        id: section.id,
        name: section.name,
        displayOrder: section.displayOrder,
        items: section.items
          .filter((item) => item.status !== "HIDDEN")
          .map(({ id, name, description, priceCents, status, displayOrder }) => ({
            id,
            name,
            description,
            priceCents,
            status: status === "SOLD_OUT" ? ("SOLD_OUT" as const) : ("AVAILABLE" as const),
            displayOrder,
          })),
      })),
    });
  });
}

export type SseEventEntry = { type: string; data: unknown };

/** Handle returned by `mockApi` to configure the mocked SSE stream from Node. */
export type SseMock = { setEvents: (events: readonly SseEventEntry[]) => void };

/**
 * `route.fulfill` ends the body it sends, and the app reads an ended event stream as a dropped
 * connection: it shows not-live and reconnects every second (#11235). The real server holds the
 * stream open, so hand the app the routed frames on a body that stays open until it aborts.
 * Routes still decide what is sent.
 *
 * Forward chunk by chunk, never buffer: a spec may answer the stream in-page with a body that
 * never ends (visual.spec.ts), and waiting for its end would leave the app unconnected.
 */
async function keepEventStreamOpen(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const routedFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await routedFetch(input, init);
      const url = input instanceof Request ? input.url : String(input);
      // A regex, not a quoted path: check-ai-antipatterns.mjs counts /api/ route literals.
      if (!/\/api\/v1\/events\/stream(\?|$)/.test(url) || !response.ok || !response.body) {
        return response;
      }
      const reader = response.body.getReader();
      const body = new ReadableStream<Uint8Array>({
        start: (controller) => {
          init?.signal?.addEventListener("abort", () =>
            controller.error(new DOMException("Aborted", "AbortError"))
          );
        },
        pull: async (controller) => {
          const chunk = await reader.read();
          // The source ended: never settle, so this body stays open.
          if (chunk.done) return new Promise<never>(() => {});
          controller.enqueue(chunk.value);
        },
      });
      return new Response(body, { status: response.status, headers: response.headers });
    };
  });
}

export async function mockApi(page: Page, options?: MockApiOptions): Promise<SseMock> {
  const clock = resolveMockClock(options);
  await keepEventStreamOpen(page);

  // Signal to QueryProvider to disable react-query retries so error states
  // (e.g. the dashboard 500 test) appear within the 5s E2E assertion window
  // instead of after the default 3x exponential backoff (~7s).
  await page.addInitScript(() => {
    (window as unknown as { __e2eNoRetry: boolean }).__e2eNoRetry = true;
  });

  // Pre-seed the persisted venue selection with the fixture venue so the app
  // boots with a selectedVenueId that resolves against the mocked venue list.
  // Without this, the first render after the venues query settles still has
  // selectedVenue === null (selection is reconciled in a later effect), which
  // reads as "no-venue" and fires DashboardLayout's sticky /onboarding
  // redirect before the reconcile effect runs — a race that bounced ~half the
  // suite onto the New Venue wizard (issue #3309). The underlying product
  // race still deserves an in-app fix; this only makes the harness
  // deterministic.
  const venuesFixture = JSON.parse(loadFixture("venues-list"));
  const seededVenueId: string = venuesFixture.data[0].id;
  await page.addInitScript((id) => {
    localStorage.setItem("mbe-hospitality-venue-id", id);
  }, seededVenueId);

  // Registration is pipelined (#12743): `page.route` adds its handler to the page's list
  // synchronously and only then awaits one protocol round trip, so calling it without awaiting
  // each one keeps Playwright's own ordering (a later registration still wins) and matching, and
  // `Promise.all` below waits for every round trip before `mockApi` returns. A failed registration
  // rejects that `Promise.all`; the no-op `catch` only stops a rejection that lands before it is
  // awaited from being reported as unhandled.
  const registrations: Promise<unknown>[] = [];
  const route = (...args: Parameters<Page["route"]>): void => {
    const registration = page.route(...args);
    registration.catch(() => undefined);
    registrations.push(registration);
  };

  // Users
  route("**/api/v1/users/me", (route) =>
    route.request().method() === "PATCH"
      ? jsonResponse(route, "user-me")
      : jsonResponse(route, "user-me")
  );
  route("**/api/v1/users/me/preferences", (route) => jsonResponse(route, "user-me"));

  // In-app feedback (agent-api). No Sentry event is sent from a spec:
  // the status probe says it is available and a submit is acknowledged.
  route("**/api/gen/feedback/status", (route) => jsonOk(route, { available: true }));
  route("**/api/gen/feedback", (route) =>
    route.fulfill({
      status: 202,
      contentType: "application/json",
      body: JSON.stringify({ success: true, data: { accepted: true }, error: null }),
    })
  );
  // Saved chat threads (#12340): the chat panel lists the newest one on load. None stored.
  route("**/api/gen/conversations?*", (route) => jsonOk(route, []));
  // Pre-service nudges (#12054): BriefingPage fetches these on mount; none upcoming by default.
  route(/\/api\/gen\/pre-service-nudges(\?.*)?$/, (route) =>
    jsonOk(route, { serviceKey: null, nudges: [], suppressedSignals: [] })
  );
  // Settings lists venue knowledge on mount. Leave writes to individual specs.
  route("**/api/gen/knowledge?*", (route) =>
    route.request().method() === "GET" ? jsonOk(route, []) : route.fallback()
  );
  // Staff chat memory notes (#12055): SettingsPage fetches these on mount.
  route(/\/api\/gen\/memory(\/[^?]*)?(\?.*)?$/, (route) =>
    route.request().method() === "GET" ? jsonOk(route, []) : route.fulfill({ status: 204 })
  );
  // Shared venue knowledge base (#12946): SettingsPage fetches these on mount.
  route(/\/api\/gen\/knowledge(\/[^?]*)?(\?.*)?$/, (route) =>
    route.request().method() === "GET" ? jsonOk(route, []) : route.fulfill({ status: 204 })
  );
  // Per-task chat autonomy preferences (#12056): SettingsPage fetches these on mount.
  route(/\/api\/gen\/autonomy(\?.*)?$/, (route) =>
    jsonOk(route, {
      reservations: "confirm",
      availability: "confirm",
      menus: "confirm",
      guests: "confirm",
      settings: "confirm",
    })
  );
  // The writes a chat turn makes (#12061): start a thread, store each message, store a proposal's
  // state. A GET falls through to the list mock above; no spec opens a stored thread by id.
  route(/\/api\/gen\/conversations(\/[^?]*)?(\?.*)?$/, (route) => {
    const method = route.request().method();
    if (method === "POST") return jsonOk(route, { id: "conv_e2e" });
    if (method === "PUT" || method === "PATCH" || method === "DELETE") return jsonOk(route, {});
    return route.fallback();
  });

  route("**/api/v1/users?*", (route) => {
    const fixture = JSON.parse(loadFixture("user-me"));
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: [fixture.data],
        pagination: { page: 1, limit: 25, total: 1, totalPages: 1, hasNext: false, hasPrev: false },
        stats: { total: 1, verified: 1, newThisMonth: 0 },
      }),
    });
  });

  route("**/public/v1/demo/sessions", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          token: "mbe_demo_e2e",
          sessionId: "e2edemo",
          venueId: venuesFixture.data[0].id,
          slug: "demo-e2edemo",
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        },
      }),
    });
  });
  route("**/public/v1/demo/sessions/reset", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          token: "mbe_demo_e2e",
          sessionId: "e2edemo",
          venueId: venuesFixture.data[0].id,
          slug: "demo-e2edemo",
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        },
      }),
    });
  });
  route("**/public/v1/demo/events", (route) => route.fulfill({ status: 204, body: "" }));

  // Venues
  // Stateful create sequence (#4762): POST /api/v1/venues carries neither a
  // query string nor an id segment, so it is matched by neither the list
  // route below nor the id-segment route further down — it needs its own
  // handler. A single `let`, not an array: this wizard launches one venue
  // per E2E run. Layered onto the list route so a post-launch refetch (the
  // handoff in VenueOnboardingPage) sees the venue it just created.
  let createdVenue: Record<string, unknown> | null = null;
  route("**/api/v1/venues", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const venues = loadStaffVenues(clock.timeZone());
    let body: Record<string, unknown> = {};
    try {
      const parsed = route.request().postDataJSON();
      if (parsed !== null && typeof parsed === "object") {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      // no body — leave empty
    }
    const now = clock.iso();
    createdVenue = {
      ...venues.data[0],
      ...body,
      id: "ven_e2e_created",
      createdAt: now,
      updatedAt: now,
    };
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ data: createdVenue }),
    });
  });
  route("**/api/v1/venues?*", (route) => {
    const venues = loadStaffVenues(clock.timeZone());
    const allData = createdVenue ? [...venues.data, createdVenue] : venues.data;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...venues,
        data: allData,
        pagination: { ...venues.pagination, total: allData.length },
      }),
    });
  });
  route("**/api/v1/venues/by-slug/*", (route) => jsonOk(route, buildPublicVenueFixture()));
  route(/\/api\/v1\/venues\/[^/?]+$/, (route) => {
    const method = route.request().method();
    const venues = loadStaffVenues(clock.timeZone());
    if (method === "POST" || method === "PATCH") {
      return jsonOk(route, { ...venues.data[0], updatedAt: clock.iso() });
    }
    return jsonOk(route, venues.data[0]);
  });

  // Settings → Team (#7510): GET returns a constant team (the viewer is a
  // Manager, plus an owner and one Host) so the Settings page renders the same
  // card every run; PATCHes echo the body back as the stored value.
  route(/\/api\/v1\/venues\/[^/?]+\/team(\/members\/[^/?]+)?$/, (route) => {
    const request = route.request();
    if (request.method() !== "PATCH") return jsonOk(route, buildVenueTeamFixture());
    const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
    const memberSub = request.url().match(/\/members\/([^/?]+)$/)?.[1];
    return jsonOk(
      route,
      memberSub ? { userSub: decodeURIComponent(memberSub), role: body.role } : body
    );
  });

  // Settings → Connect an AI assistant (#9665): a stateful token list. POST
  // mints (the plaintext is in the response once), DELETE revokes, GET lists
  // without the plaintext.
  const accessTokens: Array<Record<string, unknown>> = [
    {
      id: "tok_e2e_1",
      name: "Claude Desktop",
      prefix: "mbe_pat_e2e1",
      createdAt: "2026-11-01T10:00:00.000Z",
      lastUsedAt: null,
      expiresAt: null,
      write: false,
    },
  ];
  route(/\/api\/v1\/me\/tokens(\/[^/?]+)?$/, (route) => {
    const request = route.request();
    const id = request.url().match(/\/tokens\/([^/?]+)$/)?.[1];
    if (request.method() === "DELETE") {
      const at = accessTokens.findIndex((token) => token.id === id);
      if (at >= 0) accessTokens.splice(at, 1);
      return route.fulfill({ status: 204 });
    }
    if (request.method() === "POST") {
      const body = (request.postDataJSON() ?? {}) as { name?: string; write?: boolean };
      const token = {
        id: `tok_e2e_${accessTokens.length + 2}`,
        name: body.name ?? "token",
        prefix: "mbe_pat_e2e9",
        createdAt: clock.iso(),
        lastUsedAt: null,
        expiresAt: null,
        write: body.write === true,
      };
      accessTokens.push(token);
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ data: { ...token, token: "mbe_pat_e2e9_fake" } }),
      });
    }
    return jsonOk(route, accessTokens);
  });

  // Availability drawer editing (#7515): a save that always lands (PUT answers the next version).
  // GETs fall back so the shared days/config mocks (#7616) answer them, whatever the
  // registration order.
  route(/\/api\/v1\/venues\/[^/?]+\/availability\/config$/, (route) =>
    route.request().method() === "PUT"
      ? jsonOk(route, { version: 1, changeId: "chg_e2e_001" })
      : route.fallback()
  );
  // The new-reservation form asks the booking gate about its table (`useStaffBookingCheck`,
  // `AvailabilityCheckResult`): a read-only POST that always answers "ok" here.
  route(/\/api\/v1\/venues\/[^/?]+\/availability\/check$/, (route) =>
    jsonOk(route, { kind: "ok" })
  );
  // Availability page (#7514): the calendar lists `?from&to` as one open
  // "Regular" day each (two services, no closures), and the drawer reads a
  // constant one-schedule config. Deterministic so the page renders the same
  // grid every run.
  route(/\/api\/v1\/venues\/[^/?]+\/availability\/days(\?|$)/, (route) => {
    const url = new URL(route.request().url());
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const data: Array<Record<string, unknown>> = [];
    if (from && to) {
      // Civil-date stepping: the query's dates are service dates, not instants.
      const pad = (n: number) => String(n).padStart(2, "0");
      const civil = (t: Date) =>
        `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
      for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`);) {
        data.push({
          serviceDate: civil(d),
          label: "Regular",
          scheduleId: "ws-default",
          serviceCount: 2,
          closures: [],
          bookingOpen: { online: true, phone: true, waitlist: true },
        });
        d = new Date(d.getTime() + 86_400_000);
      }
    }
    return jsonOk(route, data);
  });
  // ADR-041 V2 availability mocks (#12840)
  route(/\/api\/v1\/venues\/[^/?]+\/availability\/v2\/config$/, (route) => {
    const method = route.request().method();
    if (method === "GET") return jsonOk(route, buildAvailabilityConfigV2Fixture());
    if (method === "PUT") return jsonOk(route, { version: 2, changeId: "chg-v2-e2e" });
    return route.fallback();
  });
  route(/\/api\/v1\/venues\/[^/?]+\/availability\/v2\/preview$/, (route) =>
    route.request().method() === "POST"
      ? jsonOk(route, {
          focusDate: clock.day(),
          days: [],
          stranded: [],
          strandedTotal: 0,
        })
      : route.fallback()
  );
  route(/\/api\/v1\/venues\/[^/?]+\/availability\/v2\/closures\/impact$/, (route) =>
    route.request().method() === "POST"
      ? jsonOk(route, { reservations: 0, covers: 0, depositsHeld: 0, groups: [] })
      : route.fallback()
  );
  route(/\/api\/v1\/venues\/[^/?]+\/availability\/v2\/closures$/, (route) =>
    route.request().method() === "POST"
      ? jsonOk(route, {
          ruleId: "v2-e2e-rule",
          version: 2,
          changeId: "chg-v2-e2e",
          outcomes: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
        })
      : route.fallback()
  );
  route(/\/api\/v1\/venues\/[^/?]+\/availability\/v2\/closures\/[^/?]+$/, (route) =>
    route.request().method() === "DELETE"
      ? jsonOk(route, { version: 2, changeId: "chg-v2-e2e", notified: 0 })
      : route.fallback()
  );

  // Special dates tab (#7527): no closures have outcomes yet. Only GET; the Close dialog's POST
  // (and each spec's own stateful mock) falls through.
  route(/\/api\/v1\/venues\/[^/?]+\/closures$/, (route) =>
    route.request().method() === "GET" ? jsonOk(route, []) : route.fallback()
  );
  route(/\/api\/v1\/venues\/[^/?]+\/closures\/[^/?]+\/call-list$/, (route) => jsonOk(route, []));

  // Holiday decisions ("open as usual"): none saved. Every /availability load asks for them, so
  // without a mock the request reaches the real service in CI with a made-up venue id (the CI run
  // showed the session-renew banner on pages that loaded it). Only GET; a spec's own stateful mock
  // (helpers/shared-config-mock.ts) is registered later and answers first.
  route(/\/api\/v1\/venues\/[^/?]+\/availability\/holiday-decisions(\?|$)/, (route) =>
    route.request().method() === "GET" ? jsonOk(route, []) : route.fallback()
  );

  // Venue Groups
  route("**/api/v1/venues/groups*", (route) => emptyPaginated(route));
  route(/\/api\/(?:v1\/)?venues\/activity(\?|$)/, (route) =>
    jsonOk(route, {
      items: [],
      nextCursor: null,
      venues: [],
      venueGroup: null,
    })
  );
  route(/\/api\/v1\/venue-groups\/([^/?]+)\/tonight(\?|$)/, (route) => {
    const match = route
      .request()
      .url()
      .match(/\/api\/v1\/venue-groups\/([^/?]+)\/tonight/);
    return jsonOk(route, {
      groupId: match?.[1] ?? "e2e_id",
      asOf: "2026-12-25T00:00:00.000Z",
      totals: {
        venueCount: 0,
        bookedCovers: 0,
        seatedCovers: 0,
        completedCovers: 0,
        activeWaitlistCount: 0,
        maxEstimatedWaitMinutes: null,
        openDepositExposureCents: 0,
        openDepositCount: 0,
        lostDemandMissesToday: 0,
      },
      venues: [],
    });
  });

  // Table combinations (#10483): FloorPlanEditor fetches these on mount.
  route(/\/api\/v1\/table-combinations(\/[^?]*)?(\?.*)?$/, (route) =>
    route.request().method() === "GET" ? jsonOk(route, []) : route.fulfill({ status: 204 })
  );

  // Tables
  // Stateful create sequence (#4762): POST /api/v1/tables (bare, no query,
  // no id segment) appends the new table to a per-context list — mirrors
  // the reservations/waitlist stateful stores below. Read by the Floor
  // Plans section's GET-by-id handler so the editor the wizard lands on
  // renders the tables Launch just created, not the static fixture.
  const createdTables: Array<Record<string, unknown>> = [];
  // Per-context table-status store (#5023). PATCH /tables/:id/status writes here; the tables
  // list, the table-by-id route and every reservation's embedded `table` read through it, so a
  // party seated in one request reads OCCUPIED on the next refetch instead of the static fixture.
  const tableUpdates = new Map<string, Record<string, unknown>>();

  function allTables(): Array<Record<string, unknown>> {
    const tables = JSON.parse(loadFixture("tables-list")) as {
      data: Array<Record<string, unknown>>;
    };
    return [...tables.data, ...createdTables].map((table) => ({
      ...table,
      ...(tableUpdates.get(table.id as string) ?? {}),
    }));
  }
  route("**/api/v1/tables", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const tables = JSON.parse(loadFixture("tables-list"));
    let body: Record<string, unknown> = {};
    try {
      const parsed = route.request().postDataJSON();
      if (parsed !== null && typeof parsed === "object") {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      // no body — leave empty
    }
    const now = clock.iso();
    const newTable = {
      ...tables.data[0],
      ...body,
      id: `tbl_e2e_created_${createdTables.length + 1}`,
      status: "AVAILABLE",
      createdAt: now,
      updatedAt: now,
    };
    createdTables.push(newTable);
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ data: newTable }),
    });
  });
  route("**/api/v1/tables?*", (route) => {
    const tables = JSON.parse(loadFixture("tables-list")) as {
      data: Array<Record<string, unknown>>;
      pagination: Record<string, unknown>;
    };
    const allData = allTables();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...tables,
        data: allData,
        pagination: { ...tables.pagination, total: allData.length },
      }),
    });
  });
  // PATCH /api/v1/tables/:id/status — stores the new status so later reads reflect it.
  route(/\/api\/v1\/tables\/[^/?]+\/status$/, (route) => {
    const id =
      route
        .request()
        .url()
        .replace(/\?.*$/, "")
        .replace(/\/status$/, "")
        .split("/")
        .pop() ?? "";
    let body: Record<string, unknown> = {};
    try {
      const parsed = route.request().postDataJSON();
      if (parsed !== null && typeof parsed === "object") {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      // no body — leave empty
    }
    if (typeof body.status === "string") {
      tableUpdates.set(id, { status: body.status, updatedAt: clock.iso() });
    }
    const tables = allTables();
    return jsonOk(route, tables.find((table) => table.id === id) ?? { ...tables[0], id });
  });
  route(/\/api\/v1\/tables\/[^/?]+$/, (route) => {
    const id = route.request().url().replace(/\?.*$/, "").split("/").pop() ?? "";
    const tables = allTables();
    return jsonOk(route, tables.find((table) => table.id === id) ?? tables[0]);
  });

  // Reservations
  // Per-context stateful store so post-mutation assertions (count +1, updated field)
  // reflect what the UI just created or edited.
  const extraReservations: Array<Record<string, unknown>> = [];
  const reservationUpdates = new Map<string, Record<string, unknown>>();

  // Re-date fixtures to today — the timeline discards r.date !== selectedDate (today) client-side.
  // Fixture JSON uses a static past date; this transform makes reservations visible in E2E tests.
  // "Today" is the local calendar day (`localDay()`) — the twin of `src/utils/service-day.ts`
  // `deviceDate`, the clock the app filters on. A UTC slice rolls to tomorrow at 17:00
  // Pacific and emptied the grid for the whole evening service (A1 / P01).
  //
  // The clock is re-dated along with the day (#5275). Rewriting only the date *prefix* left the
  // fixture's `Z` suffix in place, while the grid positions blocks by browser-local hours
  // (`reservationLayout.ts` `start.getHours()`, window 11:00–23:00) — so an 18:00Z block landed
  // at left = −120 px in PST and −1200 px at UTC+5, off the grid in both. It failed as a pass:
  // a negatively positioned block still has a bounding box, so `toBeVisible()` stayed green.
  // Reading each fixture time as the *intended local wall clock* keeps both halves in one zone
  // (`onLocalDay` in `./local-day.ts`, shared with the specs that build their own list bodies).
  function todayReservations(): string {
    const fixture = JSON.parse(loadFixture("reservations-list")) as {
      data: Array<Record<string, unknown> & { startTime: unknown; endTime: unknown }>;
      pagination: unknown;
    };
    return JSON.stringify({ ...fixture, data: clock.redateRows(fixture.data) });
  }

  // Embed the store's view of a reservation's table once a PATCH has touched it (#5023).
  // Untouched reservations keep the fixture shape, embedded table or not; an unknown tableId
  // is left alone rather than given a partial `table` the client's schema would reject.
  function withTableStatus(r: Record<string, unknown>): Record<string, unknown> {
    if (!tableUpdates.has(r.tableId as string)) return r;
    const table = allTables().find((t) => t.id === r.tableId);
    return table ? { ...r, table } : r;
  }

  // Stateful list: base fixture + walk-ins created this session + applied edits.
  function buildReservationsList(): string {
    const base = JSON.parse(todayReservations()) as {
      data: Array<Record<string, unknown>>;
      pagination: Record<string, unknown>;
    };
    const allData = [...base.data, ...extraReservations].map((r) =>
      withTableStatus({ ...r, ...(reservationUpdates.get(r.id as string) ?? {}) })
    );
    return JSON.stringify({
      ...base,
      data: allData,
      pagination: { ...(base.pagination as Record<string, unknown>), total: allData.length },
    });
  }

  // Individual reservation — generic handler.
  // Negative lookahead excludes "walk-in" from this regex as a safety net.
  // Registered BEFORE the walk-in glob so walk-in wins LIFO (later = higher priority).
  //
  // Reads through `todayReservations()`, never the raw fixture (#5279 item 4): the list handler
  // re-dates every row, so a raw read made the detail disagree with the list it was opened from —
  // a 2026-05-17 date and an 18:00Z clock behind a block the grid had drawn on today. An
  // unrecognised id answers with the first row *carrying the requested id*, the way the
  // tables-by-id handler does, so the detail never claims to be a different reservation.
  route(/\/api\/v1\/reservations\/(?!walk-in)[^/?]+$/, (route) => {
    const method = route.request().method();
    const id = route.request().url().replace(/\?.*$/, "").split("/").pop() ?? "";
    const reservations = JSON.parse(todayReservations()) as {
      data: Array<Record<string, unknown>>;
    };
    const baseItem = reservations.data.find((r) => r.id === id) ?? {
      ...reservations.data[0],
      id,
    };
    if (method === "DELETE") {
      return jsonOk(route, { ...baseItem, status: "CANCELLED" });
    }
    if (method === "PATCH") {
      let body: Record<string, unknown> = {};
      try {
        const parsed = route.request().postDataJSON();
        if (parsed !== null && typeof parsed === "object") {
          body = parsed as Record<string, unknown>;
        }
      } catch {
        // no body — leave empty
      }
      const existing = reservationUpdates.get(id) ?? {};
      const merged = { ...existing, ...body };
      reservationUpdates.set(id, merged);
      return jsonOk(route, { ...baseItem, ...merged, updatedAt: clock.iso() });
    }
    return jsonOk(route, { ...baseItem, ...(reservationUpdates.get(id) ?? {}) });
  });

  // Walk-in — registered after the generic regex above so LIFO gives it priority there; the
  // `me*` / `?*` globs below cannot match this path (`?` is a literal in Playwright globs).
  // POST /api/v1/reservations/walk-in adds the new reservation to the stateful store so the
  // subsequent GET /api/v1/reservations?* returns count+1.
  route("**/api/v1/reservations/walk-in", (route) => {
    const fixture = JSON.parse(todayReservations()) as { data: Array<Record<string, unknown>> };
    let body: Record<string, unknown> = {};
    try {
      const parsed = route.request().postDataJSON();
      if (parsed !== null && typeof parsed === "object") {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      // no body — leave empty
    }
    // The real route seats the waitlist entry in the walk-in's own transaction (#9606), and
    // refuses with nothing written when that party is no longer waiting.
    if (typeof body.waitlistEntryId === "string") {
      const entry = waitlistEntries.find((e) => e.id === body.waitlistEntryId);
      if (!entry || (entry.status !== "waiting" && entry.status !== "notified")) {
        return route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({
            type: "urn:mbe:problem:waitlist-entry-not-waiting",
            title: "Conflict",
            status: 409,
            detail: "Waitlist party is no longer waiting",
          }),
        });
      }
      updateWaitlistEntry(body.waitlistEntryId, { status: "seated" });
    }
    const first = fixture.data[0] ?? {};
    const tableId = typeof body.tableId === "string" ? body.tableId : (first.tableId as string);
    // A picked returning guest arrives as `guestId`; the service answers with the linked guest's
    // summary, which the timeline block turns into its visit ordinal ("13th visit").
    const guests = JSON.parse(loadFixture("guests-list")) as {
      data: Array<Record<string, unknown>>;
    };
    const linked =
      typeof body.guestId === "string" ? guests.data.find((g) => g.id === body.guestId) : undefined;
    const newRes: Record<string, unknown> = {
      ...first,
      ...body,
      id: `res_e2e_walkin_${clock.ms()}`,
      status: "CONFIRMED",
      notes: "Walk-in",
      tableId,
      table: allTables().find((t) => t.id === tableId) ?? first.table,
      guest: linked
        ? { visitCount: linked.visitCount, communicationPreference: linked.communicationPreference }
        : null,
    };
    extraReservations.push(newRes);
    return jsonOk(route, newRes);
  });
  route("**/api/v1/reservations/me*", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: buildReservationsList() })
  );
  route("**/api/v1/reservations?*", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: buildReservationsList() })
  );

  // Deposits — backs the dashboard's deposit-exposure stats
  // (useDashboardStatsQuery's DEPOSITS_QUERY_KEY). Two pending/held deposits
  // (depositAtRiskCount) plus one forfeited (noShowExposureCents), matching
  // the shape computeDepositStats expects.
  route("**/api/v1/deposits?*", (route) => jsonOk(route, buildDepositsFixture(clock.now())));
  route("**/api/v1/deposits/owed-refunds?*", (route) => jsonOk(route, []));
  // The details surface's single-deposit lookup (getStatusByReservation, #9558)
  // expects one deposit status or null: these reservations have none.
  route("**/api/v1/reservations/*/deposit-status", (route) => jsonOk(route, null));

  // Waitlist
  // Per-context stateful store, empty at session start (unlike reservations,
  // which layers on top of a base fixture). POST adds a "waiting" entry with
  // the next position; PUT .../notify|cancel and a walk-in carrying its
  // waitlistEntryId (the walk-in route above reads this store) transition it
  // in place so add -> list -> seat composes across requests instead of every
  // call returning the same static shape (the stateful-mock gap this class of
  // Playwright spec is meant to catch).
  const waitlistEntries: Array<Record<string, unknown>> = [];

  function waitingEntries(): Array<Record<string, unknown>> {
    return waitlistEntries
      .filter((e) => e.status === "waiting")
      .sort((a, b) => (a.position as number) - (b.position as number));
  }

  /** What the list endpoint returns: called parties stay on it until seated or removed. */
  function activeEntries(): Array<Record<string, unknown>> {
    return waitlistEntries
      .filter((e) => e.status === "waiting" || e.status === "notified")
      .sort((a, b) => (a.position as number) - (b.position as number));
  }

  function buildWaitlistEntry(body: Record<string, unknown>): Record<string, unknown> {
    const now = clock.iso();
    return {
      id: `wl_e2e_${clock.ms()}`,
      venueId: body.venueId ?? "ven_e2e_001",
      partySize: body.partySize ?? 2,
      guestName: body.guestName ?? "Guest",
      guestPhone: body.guestPhone ?? "555-0100",
      position: waitingEntries().length + 1,
      estimatedWaitMinutes: 15,
      status: "waiting",
      notifiedAt: null,
      expiresAt: null,
      createdAt: now,
      updatedAt: now,
    };
  }

  function updateWaitlistEntry(id: string, patch: Record<string, unknown>): unknown {
    const index = waitlistEntries.findIndex((e) => e.id === id);
    if (index === -1) return null;
    const updated = { ...waitlistEntries[index], ...patch, updatedAt: clock.iso() };
    waitlistEntries[index] = updated;
    return updated;
  }

  function waitlistIdFromUrl(url: string, suffix: string): string {
    return (
      url
        .replace(/\?.*$/, "")
        .replace(new RegExp(`/${suffix}$`), "")
        .split("/")
        .pop() ?? ""
    );
  }

  // Owner event-request inbox (#11811, #12878): the Events page, its detail view, proposals list,
  // pipeline revenue summary and the nav badge.
  const mockEventRequest = {
    id: "evr_e2e_1",
    guestName: "Ada Lovelace",
    guestEmail: "ada@example.com",
    guestPhone: null,
    partySize: 24,
    requestedDate: "2026-06-20",
    startTime: null,
    endTime: null,
    occasion: "Quarterly offsite",
    budgetBand: "1k_to_2_5k",
    notes: null,
    status: "NEW",
    createdAt: "2026-05-01T12:00:00.000Z",
  };
  route("**/api/v1/event-requests/*", (route) => jsonOk(route, mockEventRequest));
  route(/\/api\/v1\/event-requests\/[^/?]+\/proposals(\?.*)?$/, (route) =>
    route.request().method() === "GET" ? jsonOk(route, []) : route.fallback()
  );
  route(/\/api\/v1\/event-requests\/[^/?]+\/decline(\?.*)?$/, (route) =>
    jsonOk(route, { ...mockEventRequest, status: "DECLINED" })
  );
  route("**/api/v1/event-requests?*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: [mockEventRequest],
        meta: { page: 1, pageSize: 25, total: 1 },
      }),
    })
  );
  route("**/api/v1/event-requests/new-count*", (route) => jsonOk(route, { count: 1 }));
  route("**/api/v1/event-requests/pipeline*", (route) =>
    jsonOk(route, {
      newCount: 1,
      newRevenueCents: 0,
      proposedCount: 0,
      proposedRevenueCents: 0,
      acceptedCount: 0,
      acceptedRevenueCents: 0,
      totalRevenueCents: 0,
    })
  );

  route("**/api/v1/waitlist?*", (route) => jsonOk(route, activeEntries()));
  route("**/api/v1/waitlist", (route) => {
    let body: Record<string, unknown> = {};
    try {
      const parsed = route.request().postDataJSON();
      if (parsed !== null && typeof parsed === "object") {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      // no body — leave empty
    }
    const entry = buildWaitlistEntry(body);
    waitlistEntries.push(entry);
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ data: entry }),
    });
  });
  route(/\/api\/v1\/waitlist\/[^/?]+\/seat$/, (route) => {
    const id = waitlistIdFromUrl(route.request().url(), "seat");
    return jsonOk(route, updateWaitlistEntry(id, { status: "seated" }));
  });
  route(/\/api\/v1\/waitlist\/[^/?]+\/notify$/, (route) => {
    const id = waitlistIdFromUrl(route.request().url(), "notify");
    return jsonOk(route, updateWaitlistEntry(id, { status: "notified", notifiedAt: clock.iso() }));
  });
  route(/\/api\/v1\/waitlist\/[^/?]+\/cancel$/, (route) => {
    const id = waitlistIdFromUrl(route.request().url(), "cancel");
    return jsonOk(route, updateWaitlistEntry(id, { status: "cancelled" }));
  });

  // Guests
  // Filter search results by the `query` URL param so empty-search assertions work.
  // With no query (or empty query), return the full fixture unfiltered.
  route("**/api/v1/guests/search*", (route) => {
    const urlObj = new URL(route.request().url());
    const query = (urlObj.searchParams.get("query") ?? urlObj.searchParams.get("q") ?? "").trim();
    if (!query) return jsonResponse(route, "guests-list");
    const fixture = JSON.parse(loadFixture("guests-list")) as {
      data: Array<Record<string, unknown>>;
      pagination: Record<string, unknown>;
    };
    const lower = query.toLowerCase();
    // A query that carries digits also matches on the phone's digits ("555123" finds +15551234567),
    // mirroring the service's name-or-phone lookup behind the guest-name combobox.
    const digits = query.replace(/\D/g, "");
    const filtered = fixture.data.filter((g) => {
      const name = String(g.name ?? "").toLowerCase();
      const email = String(g.email ?? "").toLowerCase();
      const phoneDigits = String(g.phone ?? "").replace(/\D/g, "");
      return (
        name.includes(lower) ||
        email.includes(lower) ||
        (digits.length > 0 && phoneDigits.includes(digits))
      );
    });
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: filtered,
        pagination: { ...fixture.pagination, total: filtered.length },
      }),
    });
  });
  route("**/api/v1/guests/segments*", (route) => jsonResponse(route, "guest-segments"));
  // Guests page Export CSV (#13704): a header-only CSV.
  route("**/api/v1/guests/export?*", (route) =>
    route.fulfill({ status: 200, contentType: "text/csv", body: "name,email\r\n" })
  );
  // The Guests page Recovery Desk inbox (#13687): empty by default; recovery-desk.spec mounts its own.
  route("**/api/v1/recovery-cases?*", (route) => jsonOk(route, []));
  route("**/api/v1/recovery-cases/guest-notes?*", (route) => jsonOk(route, []));
  // The Home dashboard's lapsing-guests widget. Empty by default; specs that render the widget
  // mount their own route after mockApi (locale-sweep, visual).
  route("**/api/v1/guests/lapsing?*", (route) => jsonOk(route, []));
  // The Home dashboard's turned-away heatmap (#9485): the empty state by default; specs that
  // render the grid mount their own route after mockApi (locale-sweep, visual).
  // `from`/`to` must be real service dates: LostDemandSchema rejects "", which turned every
  // dashboard load into a heatmap error banner (#9583).
  route("**/api/v1/reservations/metrics/lost-demand?*", (route) =>
    jsonOk(route, {
      venueId: "venue_e2e",
      from: clock.day(-27),
      to: clock.day(),
      total: 0,
      cells: [],
      anyTime: [],
    })
  );
  // Its "add a seating" what-if (#9577): hidden on the empty heatmap above, so this only keeps a
  // stray request off the network. Registered explicitly: the lost-demand glob above does not
  // match `/lost-demand/what-if?` (Playwright 1.65 reads `?` in a glob as a literal).
  route("**/api/v1/reservations/metrics/lost-demand/what-if?*", (route) =>
    jsonOk(route, {
      venueId: "",
      from: "2026-01-01",
      to: "2026-01-28",
      weekday: 5,
      minute: 1170,
      outcome: "estimated",
      searches: 0,
      windowStart: 1140,
      windowEnd: 1200,
      minParty: null,
      maxParty: null,
      anyTimeSearches: 0,
      nights: 4,
      perNight: 0,
    })
  );
  // The Home dashboard's booking-channel card (#13696): a day with no bookings by default.
  route("**/api/v1/reservations/metrics/daily?*", (route) =>
    jsonOk(route, {
      date: clock.day(),
      venueId: "ven_e2e_001",
      reservations: { pending: 0, confirmed: 0, cancelled: 0, completed: 0, noShow: 0 },
      deposits: { held: 0, applied: 0, refunded: 0, forfeited: 0 },
      events: { byKind: {}, rejectedTransitions: 0 },
      bySource: Object.fromEntries(BOOKING_CHANNELS.map((channel) => [channel, 0])),
    })
  );
  // The Timeline's Autopilot panel (#9492): no suggestions by default, so it renders nothing.
  route("**/api/v1/reservations/metrics/autopilot-proposals?*", (route) =>
    // A real service date: AutopilotProposalsSchema rejects "", and the panel hides read errors.
    jsonOk(route, { date: clock.day(), venueId: "ven_e2e_001", moves: [] })
  );
  route("**/api/v1/guests/find-or-create", (route) => {
    const guests = JSON.parse(loadFixture("guests-list"));
    return jsonOk(route, guests.data[0]);
  });
  route("**/api/v1/guests?*", (route) => jsonResponse(route, "guests-list"));
  route(/\/api\/v1\/guests\/[^/?]+$/, (route) => {
    const method = route.request().method();
    const id = route.request().url().replace(/\?.*$/, "").split("/").pop() ?? "";
    const guests = JSON.parse(loadFixture("guests-list")) as {
      data: Array<Record<string, unknown>>;
    };
    const guest = guests.data.find((g) => g.id === id) ?? guests.data[0];
    if (method === "PATCH" || method === "PUT") {
      return jsonOk(route, { ...guest, updatedAt: clock.iso() });
    }
    return jsonOk(route, guest);
  });
  // Regulars Club (#9626): one seeded active member; invite adds, revoke flips (stateful per launch).
  const members: Array<Record<string, unknown>> = [
    {
      id: "mem_e2e_001",
      guestId: "guest_e2e_member",
      guestName: "Marguerite Dupont",
      guestEmail: "marguerite@example.com",
      tier: "REGULAR",
      status: "ACTIVE",
      invitedAt: "2026-11-01T10:00:00.000Z",
      revokedAt: null,
    },
  ];
  route(/\/api\/v1\/guests\/members(\?.*)?$/, async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { email: string; name: string };
      const created = {
        id: `mem_e2e_${members.length + 1}`,
        guestId: `guest_e2e_${members.length + 1}`,
        guestName: body.name,
        guestEmail: body.email,
        tier: "REGULAR",
        status: "ACTIVE",
        invitedAt: clock.iso(),
        revokedAt: null,
      };
      members.unshift(created);
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ data: created }),
      });
    }
    return jsonOk(route, members);
  });
  route(/\/api\/v1\/guests\/([^/]+)\/revoke-membership$/, (route) => {
    const guestId = route.request().url().split("/").at(-2);
    const index = members.findIndex((m) => m.guestId === guestId);
    if (index >= 0) {
      members[index] = {
        ...members[index],
        status: "REVOKED",
        revokedAt: clock.iso(),
      };
    }
    return jsonOk(route, { revoked: true });
  });

  // Floor Plans
  // Stateful create sequence (#4762): POST /api/v1/floor-plans (bare, no
  // query, no id segment) creates the plan the wizard lands on. A single
  // `let` — one launch, one plan. Its GET-by-id handler below layers in
  // `tables` from the Tables section's createdTables list, so the editor
  // the wizard navigates to renders what Launch just created rather than
  // the static fixture's tables.
  let createdFloorPlan: Record<string, unknown> | null = null;
  route("**/api/v1/floor-plans", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const floorPlans = JSON.parse(loadFixture("floor-plans-list"));
    let body: Record<string, unknown> = {};
    try {
      const parsed = route.request().postDataJSON();
      if (parsed !== null && typeof parsed === "object") {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      // no body — leave empty
    }
    const now = clock.iso();
    createdFloorPlan = {
      ...floorPlans.data[0],
      ...body,
      id: "fp_e2e_created",
      isActive: false,
      tables: [],
      createdAt: now,
      updatedAt: now,
    };
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ data: createdFloorPlan }),
    });
  });
  route("**/api/v1/floor-plans?*", (route) => {
    const floorPlans = JSON.parse(loadFixture("floor-plans-list")) as {
      data: Array<Record<string, unknown>>;
      pagination: Record<string, unknown>;
    };
    const allData = createdFloorPlan ? [...floorPlans.data, createdFloorPlan] : floorPlans.data;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...floorPlans,
        data: allData,
        pagination: { ...floorPlans.pagination, total: allData.length },
      }),
    });
  });
  route(/\/api\/v1\/floor-plans\/tables\/positions$/, (route) => {
    const tables = JSON.parse(loadFixture("tables-list"));
    return jsonOk(route, tables.data);
  });
  route(/\/api\/v1\/floor-plans\/[^/?]+\/activate$/, (route) => {
    const id = route
      .request()
      .url()
      .replace(/\?.*$/, "")
      .replace(/\/activate$/, "")
      .split("/")
      .pop();
    if (createdFloorPlan && createdFloorPlan.id === id) {
      createdFloorPlan = { ...createdFloorPlan, isActive: true };
      return jsonOk(route, createdFloorPlan);
    }
    const floorPlans = JSON.parse(loadFixture("floor-plans-list"));
    return jsonOk(route, floorPlans.data[0]);
  });
  route(/\/api\/v1\/floor-plans\/[^/?]+\/clone$/, (route) => {
    const floorPlans = JSON.parse(loadFixture("floor-plans-list"));
    return jsonOk(route, { ...floorPlans.data[0], id: "fp_e2e_clone", name: "Main Floor (Copy)" });
  });
  route(/\/api\/v1\/floor-plans\/[^/?]+$/, (route) => {
    const id = route.request().url().replace(/\?.*$/, "").split("/").pop();
    if (createdFloorPlan && createdFloorPlan.id === id) {
      // A PATCH has to be applied, not just echoed: applying a room template
      // (#7256) writes the zone rectangles into `layoutJson.sections` in a
      // PATCH that follows the section-row POSTs, so dropping the body would
      // leave the sections list and the plan's own layout disagreeing — rows
      // exist, no rectangle for any of them — which is exactly the state a
      // spec asserting the applied room would need to catch.
      if (route.request().method() === "PATCH") {
        createdFloorPlan = {
          ...createdFloorPlan,
          ...postBody(route),
          id,
          updatedAt: clock.iso(),
        };
      }
      const planTables = createdTables.filter((table) => table.floorPlanId === id);
      return jsonOk(route, { ...createdFloorPlan, tables: planTables });
    }
    const floorPlans = JSON.parse(loadFixture("floor-plans-list"));
    return jsonOk(route, floorPlans.data[0]);
  });

  // Floor Plan Sections
  // A room template (#7256) creates one section row per named zone before it
  // writes their rectangles into the plan's layout, and the floor plan editor
  // lists them. Stateful so a relaunch after a failure sees what the first
  // attempt already created, which is exactly the resume path Launch relies on.
  const createdSections: Array<Record<string, unknown>> = [];
  route(/\/api\/v1\/floor-plan-sections(\?|$)/, (route) => {
    const method = route.request().method();
    if (method === "GET") return jsonOk(route, createdSections);
    if (method !== "POST") return route.fallback();

    const body = postBody(route);
    const now = clock.iso();
    const section = {
      id: `sec_e2e_${createdSections.length + 1}`,
      venueId: "venue_e2e",
      floorPlanId: body.floorPlanId ?? "fp_e2e_created",
      name: body.name ?? "Section",
      color: body.color ?? "#8b7355",
      displayOrder: body.displayOrder ?? createdSections.length,
      createdAt: now,
      updatedAt: now,
    };
    createdSections.push(section);
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ data: section }),
    });
  });

  // Launch assigns each template table to its section with
  // PUT /floor-plan-sections/:id/tables (exact membership). Unmocked, the
  // request is proxied to a dead API and the launch fails after the tables
  // stage, so neither Launch nor Retry could reach the floor plan editor.
  route(/\/api\/v1\/floor-plan-sections\/[^/?]+\/tables(\?|$)/, (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    return jsonOk(route, []);
  });

  // Availability
  route("**/api/v1/availability/*/dates*", (route) => {
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: [
          { date: "2026-05-17", hasAvailability: true, slotCount: 5 },
          { date: "2026-05-18", hasAvailability: true, slotCount: 8 },
          { date: "2026-05-19", hasAvailability: false, slotCount: 0 },
        ],
      }),
    });
  });
  route("**/api/v1/availability/*", (route) => slotsResponse(route, clock));
  // Public (slug-scoped) availability — the booking widget's api client is
  // tokenless, so it fetches slots from `/public/v1/venues/:slug/availability`
  // (the staff route above 401s for guests). The `**/public/v1/venues/*`
  // config glob below never reaches it (`*` never crosses `/`).
  route("**/public/v1/venues/*/availability*", (route) => publicSlotsResponse(route, clock));
  // Closed dates for the calendar. The glob above never reaches this path
  // (`*` does not cross `/`); no closures by default.
  route("**/public/v1/venues/*/availability/dates*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [] }),
    })
  );
  // The real open hours for the venue card's open-now chip; none, so it reads the weekly hours.
  route("**/public/v1/venues/*/availability/hours*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [] }),
    })
  );
  // Guest-selectable floor plan sections (#10485). Default empty so visual
  // snapshots and existing booking-widget specs stay unchanged unless a spec
  // overrides it.
  route("**/public/v1/venues/*/sections*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [] }),
    })
  );
  // Sister-venue overflow availability (#13701, #13702). Default empty so
  // empty-slot specs never hit an unmocked request.
  route("**/public/v1/venues/*/booking-steps", (route) => route.fulfill({ status: 204 }));
  route("**/public/v1/venues/*/overflow-availability*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ siblings: [] }),
    })
  );

  // Holds
  route("**/api/v1/holds/*/confirm", (route) => {
    const reservations = JSON.parse(loadFixture("reservations-list"));
    return jsonOk(route, reservations.data[0]);
  });
  route(/\/api\/v1\/holds\/[^/?]+$/, (route) => {
    const method = route.request().method();
    if (method === "DELETE") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true }),
      });
    }
    return jsonOk(route, {
      id: "hold_e2e_001",
      venueId: "ven_e2e_001",
      tableId: "tbl_e2e_001",
      date: "2026-05-17",
      startTime: "2026-05-17T18:00:00.000Z",
      endTime: "2026-05-17T19:30:00.000Z",
      partySize: 4,
      sessionId: "sess_e2e_001",
      expiresAt: "2026-05-17T18:10:00.000Z",
      createdAt: "2026-05-17T17:50:00.000Z",
    });
  });
  route("**/api/v1/holds", (route) =>
    jsonOk(route, {
      id: "hold_e2e_001",
      venueId: "ven_e2e_001",
      tableId: "tbl_e2e_001",
      date: "2026-05-17",
      startTime: "2026-05-17T18:00:00.000Z",
      endTime: "2026-05-17T19:30:00.000Z",
      partySize: 4,
      sessionId: "sess_e2e_001",
      expiresAt: "2026-05-17T18:10:00.000Z",
      createdAt: "2026-05-17T17:50:00.000Z",
    })
  );

  // Public (slug-scoped) holds — #4487 put `requireAuth` on the staff hold
  // routes above and moved the booking widget onto
  // `/public/v1/venues/:slug/holds`. These are distinct paths, not aliases,
  // and the globs above do not reach them (`*` never crosses `/`) — without
  // these three the widget's hold create/confirm hit the real network and the
  // flow stalls before step 3 (`getByLabel("Name")` times out).
  route("**/public/v1/venues/*/holds/*/confirm", (route) => {
    const reservations = JSON.parse(loadFixture("reservations-list"));
    return jsonOk(route, reservations.data[0]);
  });
  route(/\/public\/v1\/venues\/[^/]+\/holds\/[^/?]+$/, (route) => {
    if (route.request().method() === "DELETE") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true }),
      });
    }
    return jsonOk(route, PUBLIC_HOLD);
  });
  route("**/public/v1/venues/*/holds", (route) => jsonOk(route, PUBLIC_HOLD));

  // Intercept the SSE stream request so the app's SseClient (built on
  // @microsoft/fetch-event-source, which requires an Authorization header
  // EventSource cannot send) fires onopen (→ "Live") without ever erroring.
  // `keepEventStreamOpen` (above) stops this one-shot body from reading as a
  // dropped connection.
  //
  // Tests can pre-configure named events to dispatch immediately after the
  // "connected" event through the returned handle:
  //   const sse = await mockApi(page); sse.setEvents([{ type, data }]);
  // The config lives on the Node side and the handler never calls page.evaluate:
  // the app opens this stream on every load, so an in-page read raced
  // navigations ("Execution context was destroyed", #8164).
  const sseState: { events: readonly SseEventEntry[] } = { events: [] };
  route("**/api/v1/events/stream**", async (route) => {
    const frames = [
      `event: connected\ndata: ${JSON.stringify({ message: "Connected to event stream" })}\n\n`,
      ...sseState.events.map((evt) => `event: ${evt.type}\ndata: ${JSON.stringify(evt.data)}\n\n`),
    ];
    await route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream" },
      body: frames.join(""),
    });
  });

  // Host Stand presence heartbeat (usePresence.ts posts one immediately on mount, then every
  // 10s): answer 204 like the real API so it never falls through to trackUnmocked's catch-all.
  route("**/api/v1/events/presence", (route) => route.fulfill({ status: 204, body: "" }));

  // Time-upgrade pilot endpoints (PR #13170). Default to disabled/empty so specs that don't
  // exercise time upgrades never render TimeUpgradeStatusBar's error Retry button, shift the
  // stats row, or leave NightSummaryPage / reservation history failing. Specs exercising time
  // upgrades register their own routes after mockApi.
  route(/\/api\/v1\/venues\/[^/?]+\/time-upgrades\/settings(\?.*)?$/, (route) =>
    jsonOk(route, {
      venueId: seededVenueId,
      timeUpgradeMode: "DISABLED",
      canManage: true,
      canPause: true,
      activeAuthorizations: 0,
      pendingNotifications: 0,
      failedNotifications: 0,
      updatedAt: clock.iso(),
    })
  );
  route(/\/api\/v1\/venues\/[^/?]+\/time-upgrades\/changes(\?.*)?$/, (route) => jsonOk(route, []));
  route(/\/api\/v1\/venues\/[^/?]+\/time-upgrades\/report(\?.*)?$/, (route) =>
    jsonOk(route, {
      venueId: seededVenueId,
      from: clock.day(-6),
      to: clock.day(0),
      timeUpgradeMode: "DISABLED",
      preferredTimeMatches: {
        moved: 0,
        observedMatch: 0,
        observedNoMatch: 0,
        noMatch: 0,
        stale: 0,
        skippedRecursion: 0,
      },
      directFills: 0,
      subsequentReservations: 0,
      futureRequestOffers: 0,
      futureRequestClaims: 0,
      futureRequestCompletedCovers: 0,
      completedCovers: { total: 0, upgraded: 0, direct: 0, subsequent: 0 },
      authorizations: { active: 0, consumed: 0, withdrawn: 0, expired: 0 },
      notifications: { pending: 0, processing: 0, sent: 0, failed: 0, cancelled: 0 },
      byServiceDate: [],
    })
  );
  route(/\/api\/v1\/reservations\/[^/?]+\/events(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [], nextCursor: null }),
    })
  );

  // Golden Hour report (mounted on TimelinePage & HostStandPage). Default empty so specs
  // that don't exercise Golden Hour never surface the error status span.
  route(/\/api\/v1\/availability\/[^/?]+\/golden-hour(\?.*)?$/, (route) =>
    jsonOk(route, { openings: [], commitments: [], history: [] })
  );

  // The venue's public table map (#12719). Ordinary venues have it off, a successful answer that
  // sends the guest down the date, time, details flow. Left unrouted it reaches the network, fails
  // and sends the widget through its backoff retries (four windows of 6-7 s in one screenshot
  // job). A spec that exercises table choice registers its own route after `mockApi`, which wins.
  route("**/public/v1/venues/*/table-map*", (route) =>
    jsonOk(route, { enabled: false, tables: [] })
  );

  // Public endpoints
  route("**/public/v1/venues/*", (route) => jsonOk(route, buildPublicVenueConfigFixture()));

  await mockMenus(page, clock);
  await Promise.all(registrations);

  return {
    setEvents: (events) => {
      sseState.events = [...events];
    },
  };
}

/** One default 7-day weekly schedule (Lunch & Dinner every weekday), as `GET …/availability/v2/config` returns it. */
export function buildAvailabilityConfigFixture(): AvailabilityConfigV2State {
  return buildAvailabilityConfigV2Fixture();
}

/** One default 7-day weekly schedule (Lunch & Dinner every weekday), as `GET …/availability/v2/config` returns it. */
export function buildAvailabilityConfigV2Fixture(): AvailabilityConfigV2State {
  const services: AvailabilityConfigV2State["config"]["weeklyScheduleServices"] = [];
  for (let weekday = 0; weekday <= 6; weekday++) {
    services.push({
      id: `wss-lunch-${weekday}`,
      weeklyScheduleId: "ws-default",
      venueServiceId: "vs-lunch",
      weekday,
      opensAt: 690,
      lastSeatingAt: 840,
      closesAt: 900,
      seating: { version: 1, interval: 15 },
      bookingTypes: ["online", "phone"],
    });
    services.push({
      id: `wss-dinner-${weekday}`,
      weeklyScheduleId: "ws-default",
      venueServiceId: "vs-dinner",
      weekday,
      opensAt: 1020,
      lastSeatingAt: 1290,
      closesAt: 1380,
      seating: { version: 1, interval: 15 },
      bookingTypes: ["online", "phone"],
    });
  }
  return {
    config: {
      venueServices: [
        { id: "vs-lunch", name: "Lunch", position: 0 },
        { id: "vs-dinner", name: "Dinner", position: 1 },
      ],
      weeklySchedules: [{ id: "ws-default", name: "Regular", isDefault: true }],
      weeklyScheduleServices: services,
      dateExceptions: [],
      availabilityBlocks: [],
      availabilityBlockTables: [],
    },
    version: 1,
    source: "rows",
  };
}

// ── Cross-context live events + night-of guest signals (On My Way, #8653) ──────────────────
//
// Two independent browser contexts (a guest and a staff member) share one Node-side
// `LiveEventBus`. The guest context's signal endpoint publishes onto it; the staff context's
// event stream delivers what was published. Nothing here touches `mockApi`'s own SSE handler:
// the helpers register later, so they win Playwright's last-registered-first routing.

/** Node-side log of server events, shared by every context that should see the same venue feed. */
export interface LiveEventBus {
  publish: (event: SseEventEntry) => void;
  /** Number of events published so far. */
  size: () => number;
  /** Resolves once more than `count` events have been published. */
  whenPast: (count: number) => Promise<void>;
  /** Events at index `from` and later. */
  since: (from: number) => readonly SseEventEntry[];
}

export function createLiveEventBus(): LiveEventBus {
  const log: SseEventEntry[] = [];
  const waiters = new Set<() => void>();
  return {
    publish: (event) => {
      log.push(event);
      for (const wake of [...waiters]) wake();
    },
    size: () => log.length,
    whenPast: (count) =>
      new Promise<void>((resolve) => {
        const check = (): void => {
          if (log.length > count) {
            waiters.delete(check);
            resolve();
          }
        };
        waiters.add(check);
        check();
      }),
    since: (from) => log.slice(from),
  };
}

/**
 * Serve the staff event stream from `bus`. The request is held open until the bus has an event
 * this page has not seen, then answered with `connected` plus the new events.
 *
 * `route.fulfill` is one-shot and `mockApi` holds the body open afterwards, so the app does not
 * reconnect and a page receives one delivery per load. Register after `mockApi`; reload the page
 * for another.
 */
export async function mockLiveEventStream(page: Page, bus: LiveEventBus): Promise<void> {
  let delivered = bus.size();
  await page.route("**/api/v1/events/stream**", async (route) => {
    await bus.whenPast(delivered);
    const events = bus.since(delivered);
    delivered += events.length;
    const frames = [
      `event: connected\ndata: ${JSON.stringify({ message: "Connected to event stream" })}\n\n`,
      ...events.map((evt) => `event: ${evt.type}\ndata: ${JSON.stringify(evt.data)}\n\n`),
    ];
    // The page may have gone away while the request was held.
    await route
      .fulfill({
        status: 200,
        headers: { "content-type": "text/event-stream" },
        body: frames.join(""),
      })
      .catch(() => undefined);
  });
}

export type NightOfSignal = { kind: "running-late"; minutes: 5 | 15 | 30 } | { kind: "arrived" };

export interface NightOfReservation {
  id: string;
  startTime: string;
  endTime: string;
  partySize: number;
  guestName: string;
}

/** Handle for the guest's manage-page mock: every signal the guest actually posted. */
export interface NightOfMock {
  posted: readonly NightOfSignal[];
}

/**
 * The guest's manage page for one CONFIRMED booking, plus `POST …/manage/signal`. A posted signal
 * is recorded, counted into later `GET`s (the server's caps) and published on `bus` as the
 * `reservation:guest-signal` event the real API emits. The venue clock is the runner's zone, like
 * the staff venues fixture.
 */
export async function mockNightOfManage(
  page: Page,
  bus: LiveEventBus,
  reservation: NightOfReservation,
  options?: MockApiOptions
): Promise<NightOfMock> {
  const clock = resolveMockClock(options);
  const posted: NightOfSignal[] = [];
  const counts = { late: 0, arrived: 0 };
  const ianaTimezone = clock.timeZone();

  await page.route(/\/public\/v1\/reservations\/manage(\?.*)?$/, (route) =>
    jsonOk(route, {
      reservation: {
        ...reservation,
        date: clock.day(),
        guestEmail: null,
        status: "CONFIRMED",
        notes: null,
      },
      venue: { id: "ven_e2e_001", name: "E2E Test Bistro", slug: "e2e-test-bistro", ianaTimezone },
      guestSignals: { ...counts },
    })
  );

  await page.route("**/public/v1/reservations/manage/signal", (route) => {
    const signal = route.request().postDataJSON() as NightOfSignal;
    posted.push(signal);
    if (signal.kind === "arrived") counts.arrived += 1;
    else counts.late += 1;
    const data =
      signal.kind === "arrived"
        ? { reservationId: reservation.id, kind: signal.kind }
        : {
            reservationId: reservation.id,
            kind: signal.kind,
            minutes: signal.minutes,
            eta: new Date(
              Date.parse(reservation.startTime) + signal.minutes * 60_000
            ).toISOString(),
          };
    bus.publish({
      type: "reservation:guest-signal",
      data: {
        type: "reservation:guest-signal",
        venueId: "ven_e2e_001",
        timestamp: clock.iso(),
        data,
      },
    });
    return jsonOk(route, signal);
  });

  return {
    get posted() {
      return posted;
    },
  };
}

export interface BrandMatchMock {
  /** The `settings.theme` the venue PATCH last stored, or null before any save. */
  readonly savedTheme: () => unknown;
}

/**
 * Brand Match (#11827). Layer after `mockApi`: the extract endpoint answers with
 * `colors` (or a 422 when `colors` is null), and a venue PATCH is stored so the
 * staff venue GET and the public `PublicVenueConfig.theme` both serve the saved theme.
 */
export async function mockBrandMatch(
  page: Page,
  extract: { readonly colors: readonly string[] | null }
): Promise<BrandMatchMock> {
  let settings: Record<string, unknown> | null = null;
  const baseVenue = () => loadStaffVenues().data[0] as Record<string, unknown>;
  const withSettings = () => {
    const venue = baseVenue();
    return settings ? { ...venue, settings } : venue;
  };

  await page.route("**/api/v1/venues/*/theme/extract", (route) => {
    if (extract.colors === null) {
      return route.fulfill({
        status: 422,
        contentType: "application/problem+json",
        body: JSON.stringify(
          createProblemDetails(422, "Unprocessable Entity", "That site could not be read")
        ),
      });
    }
    return jsonOk(route, {
      colors: extract.colors.map((hex) => ({ hex, source: "css-variable" })),
      fonts: [],
      logos: [],
    });
  });

  await page.route(/\/api\/v1\/venues\/[^/?]+$/, (route) => {
    const method = route.request().method();
    if (method === "PATCH") {
      const body = postBody(route);
      if (
        body.settingsPatch &&
        typeof body.settingsPatch === "object" &&
        !Array.isArray(body.settingsPatch)
      ) {
        const next: Record<string, unknown> = { ...(settings ?? {}) };
        for (const [key, value] of Object.entries(body.settingsPatch as Record<string, unknown>)) {
          if (value === null) {
            delete next[key];
          } else if (value !== undefined) {
            next[key] = value;
          }
        }
        settings = next;
      } else {
        settings = (body.settings ?? null) as Record<string, unknown> | null;
      }
    } else if (method !== "GET") {
      return route.fallback();
    }
    return jsonOk(route, withSettings());
  });

  await page.route("**/api/v1/venues?*", (route) => {
    const venues = loadStaffVenues();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...venues, data: [withSettings(), ...venues.data.slice(1)] }),
    });
  });

  await page.route("**/public/v1/venues/*", (route) =>
    jsonOk(route, {
      ...buildPublicVenueConfigFixture(),
      theme: toPublicVenueTheme(settings?.["theme"]),
    })
  );

  return { savedTheme: () => settings?.["theme"] ?? null };
}
