import { describe, expect, it, vi } from "vitest";
import type { LoadSnapshotOptions } from "./availability-snapshot.js";
import {
  gateProblem,
  judgeBooking,
  type GateRejection,
  type GateRequest,
} from "./assert-bookable.js";

vi.mock("./database.js", () => ({ prisma: {} }));

type Db = NonNullable<LoadSnapshotOptions["db"]>;

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

// Thursday 2026-11-05 in Los Angeles (PST, UTC−8). Dinner 17:00–22:00, last seating 21:00.
const NOW = new Date("2026-11-01T12:00:00Z");
const at = (localIso: string) => new Date(`${localIso}-08:00`);

const dinnerHours = {
  venueServiceId: "vs1",
  opensAt: 1020,
  lastSeatingAt: 1260,
  closesAt: 1320,
  seating: { version: 1, interval: 15 },
  bookingTypes: ["online", "phone"],
  rules: {},
};

const weekRows = (overrides: Record<string, unknown> = {}) =>
  [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    id: `wss-${weekday}`,
    venueId: "v1",
    weeklyScheduleId: "ws1",
    weekday,
    ...dinnerHours,
    ...overrides,
  }));

const closureOn = (date: string, guestMessage: string | null = null) => ({
  id: "r-closed",
  kind: "closed",
  startsOn: d(date),
  endsOn: d(date),
  scheduleId: null,
  services: null,
  pacingCap: null,
  bookingOpensAt: null,
  source: "manual",
  holidayKey: null,
  guestMessage,
  staffNote: null,
  expiresAt: null,
  deletedAt: null,
});

const blockBase = (date: string) => ({
  id: "blk-1",
  targetKind: "venue",
  venueServiceId: null,
  channels: [] as string[],
  sectionId: null,
  startsOn: d(date),
  endsOn: d(date),
  repeatWeekdays: [] as number[],
  excludedDates: [] as Date[],
  window: null,
  source: "manual",
  guestMessage: null as string | null,
  staffNote: null as string | null,
  expiresAt: null as Date | null,
  deletedAt: null as Date | null,
  tables: [] as { tableId: string }[],
});

interface FakeRows {
  weeklyScheduleServices?: unknown[];
  dateExceptions?: unknown[];
  availabilityBlocks?: unknown[];
  reservations?: unknown[];
  holds?: unknown[];
  sessionHolds?: unknown[];
  /** No availability rows; the venue's legacy `operatingHours` column is this value. */
  legacyHours?: unknown;
  /** The venue's `settings` column (booking window, party limits). */
  venueSettings?: unknown;
}

function fakeDb(rows: FakeRows = {}) {
  const delegate = (result: unknown) => ({
    findMany: vi.fn(async () => result),
    findUnique: vi.fn(async () => result),
  });
  const holds = rows.holds ?? [];
  const noRows = "legacyHours" in rows;
  const configRows = (value: unknown[]) => delegate(noRows ? [] : value);
  const db = {
    venue: delegate({
      ianaTimezone: "America/Los_Angeles",
      settings: rows.venueSettings ?? null,
      availabilityVersion: 1,
      operatingHours: rows.legacyHours ?? null,
    }),
    weeklySchedule: configRows([
      {
        id: "ws1",
        venueId: "v1",
        name: "Regular",
        isDefault: true,
        archivedAt: null,
      },
    ]),
    venueService: configRows([
      { id: "vs1", venueId: "v1", name: "Dinner", position: 0, archivedAt: null },
    ]),
    weeklyScheduleService: configRows(rows.weeklyScheduleServices ?? weekRows()),
    dateException: delegate(rows.dateExceptions ?? []),
    availabilityBlock: delegate(rows.availabilityBlocks ?? []),
    table: delegate([
      {
        id: "t1",
        name: "T1",
        capacity: 4,
        minCovers: 1,
        maxCovers: null,
        isActive: true,
        priority: 0,
      },
    ]),
    reservation: delegate(rows.reservations ?? []),
    reservationHold: {
      // The session lookup selects ids by sessionId; the snapshot load reads live holds.
      findMany: vi.fn(async (args: { where: { sessionId?: string } }) =>
        args.where.sessionId !== undefined ? (rows.sessionHolds ?? []) : holds
      ),
    },
  };
  return db as unknown as Db & { reservation: { findMany: ReturnType<typeof vi.fn> } };
}

const request = (overrides: Partial<GateRequest> = {}): GateRequest => ({
  venueId: "v1",
  tableId: "t1",
  start: at("2026-11-05T19:00:00"),
  partySize: 2,
  channel: "online",
  ...overrides,
});

const booked = (id: string, start: Date) => ({
  id,
  tableId: "t1",
  startTime: start,
  endTime: new Date(start.getTime() + 90 * 60_000),
  partySize: 2,
  expiresAt: new Date(NOW.getTime() + 10 * 60_000),
});

describe("judgeBooking", () => {
  it("accepts a seating inside the resolved service", async () => {
    expect(await judgeBooking(fakeDb(), request(), NOW)).toEqual({ kind: "ok" });
  });

  it("refuses a time outside every service as outside-availability", async () => {
    const outcome = await judgeBooking(
      fakeDb(),
      request({ start: at("2026-11-05T10:00:00") }),
      NOW
    );
    expect(outcome).toEqual({
      kind: "rejected",
      rejection: { code: "outside-availability", reason: "outside_service" },
    });
  });

  it("refuses a seating inside a closure, carrying the guest message", async () => {
    const db = fakeDb({ dateExceptions: [closureOn("2026-11-05", "Private event tonight")] });
    expect(await judgeBooking(db, request(), NOW)).toEqual({
      kind: "rejected",
      rejection: {
        code: "outside-availability",
        reason: "closed",
        message: "Private event tonight",
      },
    });
  });

  it("reports a phone seating after last seating as a soft limit", async () => {
    const outcome = await judgeBooking(
      fakeDb(),
      request({ channel: "phone", start: at("2026-11-05T21:30:00") }),
      NOW
    );
    expect(outcome).toEqual({
      kind: "rejected",
      rejection: { code: "soft-limit", limits: ["after_last_seating"] },
    });
  });

  it("refuses an online start the listing never offers as outside availability", async () => {
    const outcome = await judgeBooking(
      fakeDb(),
      request({ channel: "online", start: at("2026-11-05T21:30:00") }),
      NOW
    );
    expect(outcome).toEqual({
      kind: "rejected",
      rejection: { code: "outside-availability", reason: "outside_service" },
    });
  });

  it("reports a taken table as a conflict, and ignores the excluded reservation", async () => {
    const reservations = [booked("res-1", at("2026-11-05T19:00:00"))];
    expect(await judgeBooking(fakeDb({ reservations }), request(), NOW)).toEqual({
      kind: "conflict",
    });
    expect(
      await judgeBooking(fakeDb({ reservations }), request({ excludeReservationId: "res-1" }), NOW)
    ).toEqual({ kind: "ok" });
  });

  it("refuses a named table too small for the party as table_unavailable, not a conflict (#7591)", async () => {
    const outcome = await judgeBooking(fakeDb(), request({ partySize: 6 }), NOW);
    expect(outcome).toEqual({
      kind: "rejected",
      rejection: { code: "outside-availability", reason: "table_unavailable" },
    });
    expect(gateProblem((outcome as { rejection: GateRejection }).rejection)).toMatchObject({
      status: 422,
      code: "outside-availability",
      reason: "table_unavailable",
      detail: "This table is out of service or does not fit the party size.",
    });
  });

  it("refuses a named table that is not in the active set as table_unavailable (#7591)", async () => {
    expect(await judgeBooking(fakeDb(), request({ tableId: "t-inactive" }), NOW)).toEqual({
      kind: "rejected",
      rejection: { code: "outside-availability", reason: "table_unavailable" },
    });
  });

  it("judges the table over the booking's real end, so a short staff booking is not a conflict", async () => {
    const reservations = [booked("res-1", at("2026-11-05T20:00:00"))];
    const shortBooking = request({ channel: "phone", end: at("2026-11-05T20:00:00") });
    expect(await judgeBooking(fakeDb({ reservations }), shortBooking, NOW)).toEqual({
      kind: "ok",
    });
  });

  it("ignores the excluded hold and the caller's own session holds", async () => {
    const holds = [booked("hold-1", at("2026-11-05T19:00:00"))];
    expect(await judgeBooking(fakeDb({ holds }), request(), NOW)).toEqual({ kind: "conflict" });
    expect(
      await judgeBooking(fakeDb({ holds }), request({ excludeHoldId: "hold-1" }), NOW)
    ).toEqual({ kind: "ok" });
    expect(
      await judgeBooking(
        fakeDb({ holds, sessionHolds: [{ id: "hold-1" }] }),
        request({ excludeSessionId: "session-1" }),
        NOW
      )
    ).toEqual({ kind: "ok" });
  });

  it("loads the venue-local service day and the day before (past-midnight seatings)", async () => {
    const db = fakeDb({
      weeklyScheduleServices: weekRows({ opensAt: 1200, lastSeatingAt: 1530, closesAt: 1560 }),
    });
    // 01:00 on Friday belongs to Thursday's late service (ADR-029).
    const outcome = await judgeBooking(db, request({ start: at("2026-11-06T01:00:00") }), NOW);
    expect(outcome).toEqual({ kind: "ok" });
    // Service days D−1..D with the loader's ±1 day margin: Wed 11-04 .. Sat 11-07.
    expect(db.reservation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ date: { gte: d("2026-11-04"), lte: d("2026-11-07") } }),
      })
    );
  });
});

describe("judgeBooking Tonight cover cap", () => {
  const tonightCap = (covers: number) => ({
    ...closureOn("2026-11-05"),
    id: "r-tonight",
    kind: "different_hours",
    source: "tonight",
    pacingCap: covers,
  });
  const otherTable = { ...booked("res-other", at("2026-11-05T19:00:00")), tableId: "t2" };

  it("refuses an online booking that would push the window past the cap", async () => {
    const db = fakeDb({ dateExceptions: [tonightCap(4)], reservations: [otherTable] });
    expect(await judgeBooking(db, request({ partySize: 3 }), NOW)).toEqual({
      kind: "rejected",
      rejection: { code: "soft-limit", limits: ["pacing"] },
    });
  });

  it("accepts a booking that lands exactly on the cap", async () => {
    const db = fakeDb({ dateExceptions: [tonightCap(4)], reservations: [otherTable] });
    expect(await judgeBooking(db, request({ partySize: 2 }), NOW)).toEqual({ kind: "ok" });
  });
});

describe("judgeBooking service date", () => {
  it("refuses a client date that is not the time's service day (#7677)", async () => {
    // 19:00 PT on Nov 5 sent with date Nov 20.
    const outcome = await judgeBooking(fakeDb(), request({ serviceDate: "2026-11-20" }), NOW);
    expect(outcome).toEqual({
      kind: "rejected",
      rejection: { code: "date-mismatch", serviceDate: "2026-11-05" },
    });
  });

  it("accepts the time's own service day", async () => {
    const outcome = await judgeBooking(fakeDb(), request({ serviceDate: "2026-11-05" }), NOW);
    expect(outcome).toEqual({ kind: "ok" });
  });

  it("gives an after-midnight seating to the previous service day", async () => {
    const db = () =>
      fakeDb({
        weeklyScheduleServices: weekRows({ opensAt: 1200, lastSeatingAt: 1530, closesAt: 1560 }),
      });
    const start = at("2026-11-06T01:00:00");
    expect(await judgeBooking(db(), request({ start, serviceDate: "2026-11-05" }), NOW)).toEqual({
      kind: "ok",
    });
    expect(await judgeBooking(db(), request({ start, serviceDate: "2026-11-06" }), NOW)).toEqual({
      kind: "rejected",
      rejection: { code: "date-mismatch", serviceDate: "2026-11-05" },
    });
  });

  it("refuses an unparseable date", async () => {
    const outcome = await judgeBooking(fakeDb(), request({ serviceDate: "x" }), NOW);
    expect(outcome).toMatchObject({ kind: "rejected", rejection: { code: "date-mismatch" } });
  });

  it("on a venue with no hours, accepts the local day or the day before", async () => {
    const log = { warn: vi.fn() };
    const phone = (serviceDate: string) =>
      judgeBooking(
        fakeDb({ legacyHours: null }),
        request({ channel: "phone", serviceDate }),
        NOW,
        log
      );
    expect(await phone("2026-11-05")).toEqual({ kind: "ok" });
    expect(await phone("2026-11-20")).toMatchObject({
      kind: "rejected",
      rejection: { code: "date-mismatch" },
    });
  });
});

describe("judgeBooking on a venue that never set hours", () => {
  const logger = () => ({ warn: vi.fn() });

  it("lets a staff (phone) booking through, with a warning", async () => {
    const log = logger();
    const outcome = await judgeBooking(
      fakeDb({ legacyHours: null }),
      request({ channel: "phone" }),
      NOW,
      log
    );
    expect(outcome).toEqual({ kind: "ok" });
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ venueId: "v1", tableId: "t1" }),
      "booking_gate_no_hours_staff_allowed"
    );
  });

  it("still refuses an online booking, as listing offers nothing", async () => {
    const outcome = await judgeBooking(fakeDb({ legacyHours: null }), request(), NOW, logger());
    // Gate 3 (resolve_day): a day with zero services stops with `closed` (ADR-037).
    expect(outcome).toEqual({
      kind: "rejected",
      rejection: { code: "outside-availability", reason: "closed" },
    });
  });

  it("refuses a staff booking inside an explicit closure", async () => {
    const db = fakeDb({ legacyHours: null, dateExceptions: [closureOn("2026-11-05", "Gone")] });
    expect(await judgeBooking(db, request({ channel: "phone" }), NOW, logger())).toEqual({
      kind: "rejected",
      rejection: { code: "outside-availability", reason: "closed", message: "Gone" },
    });
  });

  it("refuses a staff booking when phone bookings are closed for the day", async () => {
    const phoneClosed = {
      ...blockBase("2026-11-05"),
      targetKind: "channel",
      channels: ["phone"],
    };
    const db = fakeDb({ legacyHours: null, availabilityBlocks: [phoneClosed] });
    expect(await judgeBooking(db, request({ channel: "phone" }), NOW, logger())).toEqual({
      kind: "rejected",
      rejection: { code: "outside-availability", reason: "booking_closed" },
    });
  });

  it("refuses a staff booking when the hours exist but cannot be read (not 'never set')", async () => {
    const db = fakeDb({ legacyHours: { version: 9, weekly: {} } });
    // Gate 3 (resolve_day): unreadable hours resolve to zero services -> `closed` (ADR-037).
    expect(await judgeBooking(db, request({ channel: "phone" }), NOW, logger())).toEqual({
      kind: "rejected",
      rejection: { code: "outside-availability", reason: "closed" },
    });
  });
});

describe("judgeBooking staff override", () => {
  const afterLast = (overrides: Partial<GateRequest> = {}) =>
    request({ start: at("2026-11-05T21:30:00"), channel: "phone", ...overrides });

  it("passes a soft limit for a phone booking with a reason, reporting what it overrode", async () => {
    const outcome = await judgeBooking(
      fakeDb(),
      afterLast({ override: { reason: "Regular, owner approved" } }),
      NOW
    );
    expect(outcome).toEqual({ kind: "ok", overrideLimits: ["after_last_seating"] });
  });

  it.each(["", "   "])("keeps a soft limit refused for the blank reason %j", async (reason) => {
    const outcome = await judgeBooking(fakeDb(), afterLast({ override: { reason } }), NOW);
    expect(outcome).toEqual({
      kind: "rejected",
      rejection: { code: "soft-limit", limits: ["after_last_seating"] },
    });
  });

  it("never overrides a closure, even with a reason", async () => {
    const db = fakeDb({ dateExceptions: [closureOn("2026-11-05")] });
    const outcome = await judgeBooking(
      db,
      request({ channel: "phone", override: { reason: "Please" } }),
      NOW
    );
    expect(outcome).toMatchObject({
      kind: "rejected",
      rejection: { code: "outside-availability", reason: "closed" },
    });
  });

  it("lets staff move a booking the Manager kept on a closed date within that date", async () => {
    // The booking's own slot is inside the whole-day closure: it was kept (keep_notify).
    const db = fakeDb({ dateExceptions: [closureOn("2026-11-05")] });
    const outcome = await judgeBooking(
      db,
      request({
        channel: "phone",
        movingFrom: at("2026-11-05T18:00:00"),
        excludeReservationId: "kept-1",
      }),
      NOW
    );
    expect(outcome).toEqual({ kind: "ok" });
  });

  it("still refuses a move onto a closed date from a slot that was not closed", async () => {
    const db = fakeDb({ dateExceptions: [closureOn("2026-11-05")] });
    const outcome = await judgeBooking(
      db,
      request({
        channel: "phone",
        start: at("2026-11-05T19:00:00"),
        movingFrom: at("2026-11-04T19:00:00"),
        excludeReservationId: "r1",
      }),
      NOW
    );
    expect(outcome).toMatchObject({
      kind: "rejected",
      rejection: { code: "outside-availability", reason: "closed" },
    });
  });

  it("reports no overridden limits when nothing needed overriding", async () => {
    const outcome = await judgeBooking(
      fakeDb(),
      request({ channel: "phone", override: { reason: "Just in case" } }),
      NOW
    );
    expect(outcome).toEqual({ kind: "ok" });
  });
});

describe("gateProblem outside-availability (#14783)", () => {
  it("names the venue's own message apart from the built-in English sentence", () => {
    const closed = { code: "outside-availability", reason: "closed" } as const;
    expect(gateProblem({ ...closed, message: "Fermé pour un mariage" })).toMatchObject({
      detail: "Fermé pour un mariage",
      guestMessage: "Fermé pour un mariage",
    });
    expect(gateProblem(closed)).not.toHaveProperty("guestMessage");
  });
});

describe("gateProblem soft-limit", () => {
  it("does not call a refused party too large: it can be under a minimum (#14746)", () => {
    expect(gateProblem({ code: "soft-limit", limits: ["party_size"] }).detail).toBe(
      "This booking is outside the party sizes taken at this time."
    );
  });
});

describe("gateProblem date-mismatch", () => {
  it("renders a 422 naming the service day", () => {
    const problem = gateProblem({ code: "date-mismatch", serviceDate: "2026-11-05" });
    expect(problem).toMatchObject({
      status: 422,
      title: "Date Mismatch",
      code: "date-mismatch",
      serviceDate: "2026-11-05",
    });
    expect(problem.detail).toContain("2026-11-05");
  });
});

describe("gateProblem", () => {
  it("renders outside-availability as a 422 ProblemDetails with the reason", () => {
    const problem = gateProblem({
      code: "outside-availability",
      reason: "closed",
      message: "Gone fishing",
    });
    expect(problem).toMatchObject({
      status: 422,
      title: "Outside Availability",
      detail: "Gone fishing",
      code: "outside-availability",
      reason: "closed",
    });
  });

  it("renders soft-limit as a 422 ProblemDetails with the limits", () => {
    const problem = gateProblem({ code: "soft-limit", limits: ["pacing"] });
    expect(problem).toMatchObject({
      status: 422,
      title: "Soft Limit",
      code: "soft-limit",
      limits: ["pacing"],
    });
    expect(problem.detail).toEqual(expect.any(String));
  });
});

describe("judgeBooking booking window at confirm (ADR-037 gate 2)", () => {
  const WINDOW = { minAdvanceBooking: 48, maxAdvanceBooking: 30, memberLeadDays: 14 };
  const refusal = {
    kind: "rejected",
    rejection: {
      code: "outside-availability",
      reason: "booking_closed",
      message: "Requested time is outside the venue's booking window",
    },
  };

  it("refuses a guest booking inside the minimum lead time", async () => {
    // NOW is 2026-11-01 12:00Z; the seating is about 4 days out, so 120 hours of lead time is too much.
    const db = fakeDb({ venueSettings: { ...WINDOW, minAdvanceBooking: 120 } });
    expect(await judgeBooking(db, request({ bookingWindow: {} }), NOW)).toEqual(refusal);
  });

  it("does not pass our own sentence off as the venue's message (#14783)", () => {
    const problem = gateProblem(refusal.rejection as GateRejection);
    expect(problem.detail).toBe(refusal.rejection.message);
    expect(problem).not.toHaveProperty("guestMessage");
  });

  it("refuses a guest booking past the maximum advance", async () => {
    const db = fakeDb({ venueSettings: { ...WINDOW, maxAdvanceBooking: 2 } });
    expect(await judgeBooking(db, request({ bookingWindow: {} }), NOW)).toEqual(refusal);
  });

  it("opens the maximum advance by the member lead days for a member window", async () => {
    const db = () => fakeDb({ venueSettings: { ...WINDOW, maxAdvanceBooking: 2 } });
    expect(await judgeBooking(db(), request({ bookingWindow: { member: true } }), NOW)).toEqual({
      kind: "ok",
    });
  });

  it("accepts a guest booking inside the window", async () => {
    const db = fakeDb({ venueSettings: WINDOW });
    expect(await judgeBooking(db, request({ bookingWindow: {} }), NOW)).toEqual({ kind: "ok" });
  });

  it("does not apply the window to the phone channel (ADR-038)", async () => {
    const db = fakeDb({ venueSettings: { ...WINDOW, minAdvanceBooking: 120 } });
    expect(await judgeBooking(db, request({ channel: "phone", bookingWindow: {} }), NOW)).toEqual({
      kind: "ok",
    });
  });

  it("applies no window unless the caller asks", async () => {
    const db = fakeDb({ venueSettings: { ...WINDOW, minAdvanceBooking: 120 } });
    expect(await judgeBooking(db, request(), NOW)).toEqual({ kind: "ok" });
  });
});

describe("judgeBooking with a stored staff override (ADR-039)", () => {
  const late = (priorOverride?: GateRequest["priorOverride"]) =>
    request({ channel: "phone", start: at("2026-11-05T21:30:00"), priorOverride });

  it("refuses a late seating with no override, as before", async () => {
    expect(await judgeBooking(fakeDb(), late(), NOW)).toEqual({
      kind: "rejected",
      rejection: { code: "soft-limit", limits: ["after_last_seating"] },
    });
  });

  it("does not stop on a limit the booking already overrode", async () => {
    const outcome = await judgeBooking(
      fakeDb(),
      late({ limits: ["after_last_seating", "pacing"] }),
      NOW
    );
    expect(outcome).toEqual({ kind: "ok", overrideLimits: ["after_last_seating"] });
  });

  it("still stops on a limit the stored override did not cover", async () => {
    const outcome = await judgeBooking(fakeDb(), late({ limits: ["pacing"] }), NOW);
    expect(outcome).toEqual({
      kind: "rejected",
      rejection: { code: "soft-limit", limits: ["after_last_seating"] },
    });
  });

  it("never lets a stored override pass a hard refusal", async () => {
    const closed = fakeDb({ dateExceptions: [closureOn("2026-11-05")] });
    const outcome = await judgeBooking(closed, late({ limits: ["after_last_seating"] }), NOW);
    expect(outcome).toMatchObject({ kind: "rejected" });
  });
});
