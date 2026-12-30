/**
 * Wire pin for every booking-write refusal at every route (#11327). The real
 * services run; only the leaves below them (database, the slot seam, the table
 * and availability reads) are faked, so these expectations do not depend on the
 * shape of the services' result types.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import type { FastifyInstance, InjectOptions } from "fastify";

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      venue: { findUnique: vi.fn() },
      table: { findUnique: vi.fn() },
      guest: { findFirst: vi.fn() },
      // Gone from the list by the time the host taps Seat.
      waitlistEntry: { findFirst: vi.fn().mockResolvedValue(null) },
      reservation: {
        findUnique: vi.fn(),
        count: vi.fn(),
        findMany: vi.fn(),
        updateMany: vi.fn(),
        // A refused public confirm looks for the booking an earlier one made (#15066).
        findFirst: vi.fn(),
      },
      reservationHold: { findUnique: vi.fn(), findMany: vi.fn(async () => []), delete: vi.fn() },
      // A hold with no deposit: the confirm looks one up whether or not it is required (ADR-040).
      deposit: { findUnique: vi.fn().mockResolvedValue(null) },
    },
  });
});
vi.mock("../services/book-slot.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  bookSlot: vi.fn(),
}));
vi.mock("../services/assert-bookable.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  assertBookable: vi.fn(),
}));
vi.mock("../services/table-venue.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isTableInVenue: vi.fn(),
  loadTableFit: vi.fn(),
}));
vi.mock("../services/current-service-day.js", () => ({
  currentServiceDay: vi.fn().mockResolvedValue("2026-05-05"),
}));
vi.mock("../services/availability.js", () => ({
  availabilityService: {
    fetchConflictData: vi.fn(),
    findBestTable: vi.fn(),
    turnMinutes: vi.fn().mockResolvedValue(90),
  },
}));
vi.mock("../services/guest-reliability.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  assessMemberWindowAccess: vi.fn(),
}));
vi.mock("../services/guest-link.js", () => ({
  resolveGuestLink: vi.fn().mockResolvedValue({ ok: true, guestId: null }),
  linkOrCreateGuest: vi.fn().mockResolvedValue({ ok: true, guestId: null }),
}));
vi.mock("../services/venue.js", () => ({
  venueService: { getById: vi.fn(), getPolicyById: vi.fn() },
  venueGroupService: {},
}));
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue_1"),
}));
vi.mock("./public-member.js", () => ({ verifiedMember: vi.fn() }));
vi.mock("../services/manage-rebook-deps.js", async () => {
  const { holdService } = await import("../services/hold.js");
  return {
    rebookRequiresDeposit: vi.fn().mockResolvedValue(false),
    defaultRebookDeps: {
      findCancelOutcome: vi.fn(),
      requiresDeposit: vi.fn(),
      loadSnapshot: vi.fn(),
      createHold: vi.fn((data: never, sessionId: string) => holdService.create(data, sessionId)),
      releaseHold: vi.fn(),
      linkOutcome: vi.fn(),
      findRebooked: vi.fn(),
    },
  };
});
vi.mock("@mbe/availability", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  rebookOffers: vi.fn(),
  rebookOfferId: () => "offer_1",
}));
vi.mock("jose", () => ({ jwtVerify: vi.fn(), createRemoteJWKSet: vi.fn(() => vi.fn()) }));

import { rebookOffers } from "@mbe/availability";
import { buildApp } from "../app.js";
import { prisma } from "../services/database.js";
import { bookSlot } from "../services/book-slot.js";
import { assertBookable } from "../services/assert-bookable.js";
import { isTableInVenue, loadTableFit } from "../services/table-venue.js";
import { availabilityService } from "../services/availability.js";
import { assessMemberWindowAccess } from "../services/guest-reliability.js";
import { venueService } from "../services/venue.js";
import { defaultRebookDeps } from "../services/manage-rebook-deps.js";
import { reservationService } from "../services/reservation.js";
import { verifiedMember } from "./public-member.js";
import { generateManageToken } from "../services/manage-token.js";
import { resetRateLimitState } from "../middleware/public-rate-limit.js";
import type { DomainServices } from "../services/domain-services.js";

const START = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
const END = new Date(START.getTime() + 2 * 60 * 60 * 1000);
const DATE = START.toISOString().slice(0, 10);
const EMAIL = "ada@example.com";

const reservation = {
  id: "res_1",
  venueId: "venue_1",
  tableId: "table_1",
  date: DATE,
  startTime: START.toISOString(),
  endTime: END.toISOString(),
  partySize: 2,
  status: "CONFIRMED",
  guestName: "Ada",
  guestEmail: EMAIL,
  guestPhone: null,
  guestId: null,
};

const row = {
  ...reservation,
  date: START,
  startTime: START,
  endTime: END,
  overrideReason: null,
  overrideLimits: [],
};

const hold = {
  id: "hold_1",
  venueId: "venue_1",
  tableId: "table_1",
  date: START,
  startTime: START,
  endTime: END,
  partySize: 2,
  sessionId: "sess_1",
  memberWindow: false,
  createdAt: START,
  expiresAt: new Date(Date.now() + 600_000),
};

const REJECTION = { code: "outside-availability", reason: "closed" } as const;
const GATE_BODY = {
  type: "about:blank",
  title: "Outside Availability",
  status: 422,
  detail: expect.any(String),
  code: "outside-availability",
  reason: "closed",
};

const problem = (status: number, title: string, detail: string, extra: object = {}) => ({
  type: "about:blank",
  title,
  status,
  detail,
  ...extra,
});

const FOREIGN_TABLE = "The requested table does not belong to this venue";
const SLOT_CONFLICT = "Time slot has a conflict with an existing reservation or hold";
const PARTY = "Party size 9 exceeds table capacity of 4";
const CHANGED_MEANWHILE = "Reservation changed meanwhile; reload and retry";

const slotRefuses = (conflict: object) =>
  vi.mocked(bookSlot).mockResolvedValue({ ok: false, conflict } as never);
const gateRefuses = () =>
  slotRefuses({ code: "NOT_BOOKABLE", message: "closed", rejection: REJECTION });
const precheckRefuses = (code: string, message: string) =>
  vi.mocked(assertBookable).mockReturnValue({ code, message } as never);
const foreignTable = () => vi.mocked(isTableInVenue).mockResolvedValue(false);
const holdIs = (value: object | null) =>
  vi.mocked(prisma.reservationHold.findUnique).mockResolvedValue(value as never);

let app: FastifyInstance;
let ip = 0;

const send = async (options: InjectOptions) => {
  ip += 1;
  const response = await app.inject({
    remoteAddress: `10.0.${ip >> 8}.${ip % 256}`,
    ...options,
    headers: { "x-auth-bypass": "true", ...options.headers },
  });
  return { status: response.statusCode, body: response.json() };
};

beforeAll(async () => {
  process.env.AUTH_AUTHORITY = "https://test.auth0.com";
  process.env.AUTH_AUDIENCE = "https://api.example.com";
  process.env.AUTH_BYPASS_IN_TESTS = "true";
  const injected = {
    ...reservationService,
    getById: vi.fn().mockResolvedValue(reservation),
  } as unknown as DomainServices["reservationService"];
  app = await buildApp({ logger: false, services: { reservationService: injected } });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  delete process.env.AUTH_BYPASS_IN_TESTS;
});

beforeEach(() => {
  resetRateLimitState();
  vi.mocked(bookSlot).mockReset();
  vi.mocked(assertBookable)
    .mockReset()
    .mockReturnValue(undefined as never);
  vi.mocked(isTableInVenue).mockReset().mockResolvedValue(true);
  vi.mocked(loadTableFit)
    .mockReset()
    .mockResolvedValue(null as never);
  vi.mocked(availabilityService.fetchConflictData).mockResolvedValue({
    reservations: [],
    holds: [],
  } as never);
  vi.mocked(availabilityService.findBestTable).mockResolvedValue({ id: "table_1" } as never);
  vi.mocked(assessMemberWindowAccess).mockReturnValue({ suspended: false } as never);
  vi.mocked(verifiedMember).mockResolvedValue(null);
  vi.mocked(prisma.venue.findUnique).mockResolvedValue({
    id: "venue_1",
    ianaTimezone: "UTC",
    settings: null,
  } as never);
  vi.mocked(prisma.table.findUnique).mockResolvedValue({ venueId: "venue_1" } as never);
  vi.mocked(prisma.reservation.findUnique).mockResolvedValue(row as never);
  vi.mocked(prisma.reservation.count).mockResolvedValue(0);
  vi.mocked(prisma.reservation.findMany).mockResolvedValue([]);
  vi.mocked(prisma.guest.findFirst).mockResolvedValue(null);
  holdIs(hold);
  vi.mocked(venueService.getById).mockResolvedValue(null);
  vi.mocked(venueService.getPolicyById).mockResolvedValue(null);
});

describe("POST /api/v1/reservations/walk-in", () => {
  const walkIn = (extra: object = {}) =>
    send({
      method: "POST",
      url: "/api/v1/reservations/walk-in",
      payload: { venueId: "venue_1", tableId: "table_1", partySize: 2, ...extra },
    });

  it("403 for a foreign table", async () => {
    foreignTable();
    expect(await walkIn()).toEqual({
      status: 403,
      body: problem(403, "Forbidden", FOREIGN_TABLE),
    });
  });

  it("422 for a party that does not fit", async () => {
    precheckRefuses("PARTY_DOES_NOT_FIT", PARTY);
    expect(await walkIn()).toEqual({
      status: 422,
      body: problem(422, "Unprocessable Entity", PARTY, { code: "party-does-not-fit" }),
    });
  });

  it.each([
    [
      "CONFLICT",
      "overlap",
      "This table is not available for that long. Pick another table.",
      { code: "table-needed-sooner" },
    ],
    ["PACING_EXCEEDED", "Pacing limit reached", "Pacing limit reached", { code: "over-pacing" }],
  ])("409 for a %s pre-check", async (code, message, detail, extra) => {
    precheckRefuses(code, message);
    expect(await walkIn()).toEqual({
      status: 409,
      body: problem(409, "Conflict", detail, extra),
    });
  });

  it("409 when the slot is lost under the lock", async () => {
    slotRefuses({ code: "CONFLICT", message: "overlap" });
    expect(await walkIn()).toEqual({
      status: 409,
      body: problem(
        409,
        "Conflict",
        "This table is not available for that long. Pick another table.",
        { code: "table-needed-sooner" }
      ),
    });
  });

  it("409 with its own type when the waitlist party is no longer waiting", async () => {
    vi.mocked(bookSlot).mockResolvedValue(null as never);
    expect(await walkIn({ waitlistEntryId: "wait_1" })).toEqual({
      status: 409,
      body: {
        ...problem(409, "Conflict", "Waitlist party is no longer waiting"),
        type: "urn:mbe:problem:waitlist-entry-not-waiting",
      },
    });
  });
});

describe("POST /api/v1/reservations", () => {
  const create = () =>
    send({
      method: "POST",
      url: "/api/v1/reservations",
      payload: {
        venueId: "venue_1",
        tableId: "table_1",
        date: DATE,
        startTime: START.toISOString(),
        endTime: END.toISOString(),
        partySize: 2,
        guestName: "Ada",
      },
    });

  it("403 for a foreign table", async () => {
    foreignTable();
    expect(await create()).toEqual({
      status: 403,
      body: problem(403, "Forbidden", FOREIGN_TABLE),
    });
  });

  it("422 for a party that does not fit", async () => {
    precheckRefuses("PARTY_DOES_NOT_FIT", PARTY);
    expect(await create()).toEqual({
      status: 422,
      body: problem(422, "Unprocessable Entity", PARTY, { code: "party-does-not-fit" }),
    });
  });

  it("409 for a conflicting pre-check", async () => {
    precheckRefuses("CONFLICT", "overlap");
    expect(await create()).toEqual({
      status: 409,
      body: problem(409, "Conflict", SLOT_CONFLICT, { code: "slot-taken" }),
    });
  });

  it("409 when the slot is lost under the lock", async () => {
    slotRefuses({ code: "CONFLICT", message: "overlap" });
    expect(await create()).toEqual({
      status: 409,
      body: problem(409, "Conflict", SLOT_CONFLICT, { code: "slot-taken" }),
    });
  });

  it("422 for a gate rejection", async () => {
    gateRefuses();
    expect(await create()).toEqual({ status: 422, body: GATE_BODY });
  });
});

describe("PATCH /api/v1/reservations/:id", () => {
  const patch = (payload: object) =>
    send({ method: "PATCH", url: "/api/v1/reservations/res_1", payload });
  const move = { tableId: "table_2" };

  it("404 when the row is gone", async () => {
    vi.mocked(prisma.reservation.findUnique).mockResolvedValue(null);
    expect(await patch({ notes: "x" })).toEqual({
      status: 404,
      body: problem(404, "Not Found", "Reservation not found"),
    });
  });

  it("400 for a status change combined with a move", async () => {
    expect(await patch({ ...move, status: "CONFIRMED" })).toEqual({
      status: 400,
      body: problem(
        400,
        "Bad Request",
        "A status change cannot be combined with a table or time change; send them as separate requests"
      ),
    });
  });

  it("409 for a move of a booking that holds no slot", async () => {
    vi.mocked(prisma.reservation.findUnique).mockResolvedValue({
      ...row,
      status: "CANCELLED",
    } as never);
    expect(await patch(move)).toEqual({
      status: 409,
      body: problem(409, "Conflict", CHANGED_MEANWHILE, { code: "booking-changed" }),
    });
  });

  it("403 for a foreign table", async () => {
    foreignTable();
    expect(await patch(move)).toEqual({
      status: 403,
      body: problem(403, "Forbidden", FOREIGN_TABLE),
    });
  });

  it("422 for a party over the table's capacity", async () => {
    vi.mocked(loadTableFit).mockResolvedValue({ minCovers: 1, maxCovers: 4, capacity: 4 } as never);
    expect(await patch({ partySize: 9 })).toEqual({
      status: 422,
      body: problem(422, "Unprocessable Entity", PARTY, { code: "party-does-not-fit" }),
    });
  });

  it("409 for a conflicting pre-check", async () => {
    precheckRefuses("CONFLICT", "overlap");
    expect(await patch(move)).toEqual({
      status: 409,
      body: problem(409, "Conflict", SLOT_CONFLICT, { code: "slot-taken" }),
    });
  });

  it("409 when the slot is lost under the lock", async () => {
    slotRefuses({ code: "CONFLICT", message: "overlap" });
    expect(await patch(move)).toEqual({
      status: 409,
      body: problem(409, "Conflict", SLOT_CONFLICT, { code: "slot-taken" }),
    });
  });

  it("409 when the booking changed meanwhile", async () => {
    vi.mocked(bookSlot).mockResolvedValue({ ok: true, value: null } as never);
    expect(await patch(move)).toEqual({
      status: 409,
      body: problem(409, "Conflict", CHANGED_MEANWHILE, { code: "booking-changed" }),
    });
  });

  it("400 when a status-only change loses the compare-and-swap", async () => {
    vi.mocked(prisma.$transaction).mockImplementationOnce(((
      run: (tx: typeof prisma) => Promise<unknown>
    ) => run(prisma)) as never);
    vi.mocked(prisma.reservation.updateMany).mockResolvedValueOnce({ count: 0 });

    expect(await patch({ status: "COMPLETED" })).toEqual({
      status: 400,
      body: problem(400, "Bad Request", "Failed to update reservation"),
    });
    expect(prisma.reservation.updateMany).toHaveBeenCalledWith({
      where: { id: "res_1", status: "CONFIRMED" },
      data: { status: "COMPLETED" },
    });
  });

  it("422 for a gate rejection", async () => {
    gateRefuses();
    expect(await patch(move)).toEqual({ status: 422, body: GATE_BODY });
  });
});

describe("POST /api/v1/holds", () => {
  const create = (extra: object = {}) =>
    send({
      method: "POST",
      url: "/api/v1/holds",
      payload: {
        venueId: "venue_1",
        date: DATE,
        time: START.toISOString(),
        partySize: 2,
        ...extra,
      },
    });

  it("404 for an unknown venue", async () => {
    vi.mocked(prisma.venue.findUnique).mockResolvedValue(null);
    expect(await create()).toEqual({
      status: 404,
      body: problem(404, "Not Found", "Venue not found"),
    });
  });

  it("403 for a foreign table", async () => {
    foreignTable();
    expect(await create({ tableId: "table_9" })).toEqual({
      status: 403,
      body: problem(403, "Forbidden", FOREIGN_TABLE),
    });
  });

  it("409 when no table is free", async () => {
    vi.mocked(availabilityService.findBestTable).mockResolvedValue(null);
    expect(await create()).toEqual({
      status: 409,
      body: problem(409, "Conflict", "No available tables for this time slot"),
    });
  });

  it("422 when the named table does not fit the party", async () => {
    precheckRefuses("PARTY_DOES_NOT_FIT", PARTY);
    expect(await create({ tableId: "table_1" })).toEqual({
      status: 422,
      body: problem(422, "Unprocessable Entity", PARTY, { code: "party-does-not-fit" }),
    });
  });

  it("409 when the named table is taken", async () => {
    precheckRefuses("CONFLICT", "That table is taken");
    expect(await create({ tableId: "table_1" })).toEqual({
      status: 409,
      body: problem(409, "Conflict", "That table is taken"),
    });
  });

  it("409 when the slot is lost under the lock", async () => {
    slotRefuses({ code: "CONFLICT", message: "overlap" });
    expect(await create()).toEqual({
      status: 409,
      body: problem(409, "Conflict", "Table is not available for this time slot"),
    });
  });

  it("422 for a gate rejection", async () => {
    gateRefuses();
    expect(await create()).toEqual({ status: 422, body: GATE_BODY });
  });
});

describe("POST /public/v1/venues/:slug/holds", () => {
  const create = () =>
    send({
      method: "POST",
      url: "/public/v1/venues/oak/holds",
      payload: {
        date: DATE,
        startTime: START.toISOString(),
        endTime: END.toISOString(),
        partySize: 2,
      },
    });
  const unavailable = (detail: string) => ({
    status: 409,
    body: problem(409, "Slot Unavailable", detail),
  });

  it("409, not 404, for a venue row that is missing", async () => {
    vi.mocked(prisma.venue.findUnique).mockResolvedValue(null);
    expect(await create()).toEqual(unavailable("Venue not found"));
  });

  it("409 when no table is free", async () => {
    vi.mocked(availabilityService.findBestTable).mockResolvedValue(null);
    expect(await create()).toEqual(unavailable("No available tables for this time slot"));
  });

  it("409 when the slot is lost under the lock", async () => {
    slotRefuses({ code: "CONFLICT", message: "overlap" });
    expect(await create()).toEqual(unavailable("Table is not available for this time slot"));
  });

  it("422 for a gate rejection", async () => {
    gateRefuses();
    expect(await create()).toEqual({ status: 422, body: GATE_BODY });
  });
});

/** Every way the confirm can refuse, as the arrangement that produces it. */
const CONFIRM_REFUSALS = {
  missing: () => holdIs(null),
  mismatch: () => holdIs({ ...hold, sessionId: "someone_else" }),
  expired: () => slotRefuses({ code: "EXPIRED", message: "x" }),
  conflict: () => slotRefuses({ code: "CONFLICT", message: "x" }),
  memberRequired: () => holdIs({ ...hold, memberWindow: true }),
  memberCap: () => {
    holdIs({ ...hold, memberWindow: true });
    vi.mocked(verifiedMember).mockResolvedValue({ email: EMAIL } as never);
    vi.mocked(prisma.reservation.count).mockResolvedValue(99);
  },
  memberSuspended: () => {
    holdIs({ ...hold, memberWindow: true });
    vi.mocked(verifiedMember).mockResolvedValue({ email: EMAIL } as never);
    vi.mocked(assessMemberWindowAccess).mockReturnValue({ suspended: true } as never);
  },
};

const NOT_FOUND = "Hold not found";
const MISMATCH = "Session ID does not match the hold";
const EXPIRED = "Hold has expired";
const TAKEN = "Time slot is no longer available";
const MEMBER_REQUIRED = "A valid member link for this email is required to book this time";
const MEMBER_CAP = "This member has reached the weekly limit for early bookings";
const MEMBER_SUSPENDED =
  "Early booking is paused for this member; please book in the public window";

describe("POST /api/v1/holds/:id/confirm", () => {
  const confirm = () =>
    send({
      method: "POST",
      url: "/api/v1/holds/hold_1/confirm",
      headers: { "x-session-id": "sess_1" },
      payload: { guestName: "Ada", guestEmail: EMAIL },
    });

  // The venue guard reads the hold first, so "missing" must pass it once.
  const missingAfterGuard = () => {
    holdIs(null);
    vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
  };

  it.each([
    ["missing", missingAfterGuard, 404, "Not Found", NOT_FOUND],
    ["mismatch", CONFIRM_REFUSALS.mismatch, 403, "Forbidden", MISMATCH],
    ["expired", CONFIRM_REFUSALS.expired, 410, "Hold Expired", EXPIRED],
    ["conflict", CONFIRM_REFUSALS.conflict, 409, "Conflict", TAKEN],
    ["memberRequired", CONFIRM_REFUSALS.memberRequired, 409, "Conflict", MEMBER_REQUIRED],
  ])("%s", async (_name, arrange, status, title, detail) => {
    arrange();
    expect(await confirm()).toEqual({ status, body: problem(status, title, detail) });
  });

  it("422 for a gate rejection", async () => {
    gateRefuses();
    expect(await confirm()).toEqual({ status: 422, body: GATE_BODY });
  });
});

describe("POST /public/v1/venues/:slug/holds/:holdId/confirm", () => {
  const confirm = () =>
    send({
      method: "POST",
      url: "/public/v1/venues/oak/holds/hold_1/confirm",
      headers: { "x-session-id": "sess_1" },
      payload: { guestName: "Ada", guestEmail: EMAIL },
    });

  it.each([
    ["missing", 404, "Not Found", NOT_FOUND],
    ["mismatch", 403, "Forbidden", MISMATCH],
    ["expired", 410, "Hold Expired", EXPIRED],
    ["conflict", 409, "Conflict", TAKEN],
    ["memberRequired", 403, "Member Link Required", MEMBER_REQUIRED],
    ["memberCap", 422, "Early Booking Limit Reached", MEMBER_CAP, { code: "MEMBER_CAP_REACHED" }],
    ["memberSuspended", 403, "Early Booking Paused", MEMBER_SUSPENDED],
  ] as const)("%s", async (name, status, title, detail, extra: object = {}) => {
    CONFIRM_REFUSALS[name]();
    expect(await confirm()).toEqual({ status, body: problem(status, title, detail, extra) });
  });

  it("422 for a gate rejection", async () => {
    gateRefuses();
    expect(await confirm()).toEqual({ status: 422, body: GATE_BODY });
  });
});

describe("POST /public/v1/venues/:slug/reservations", () => {
  const url = "/public/v1/venues/oak/reservations";
  const book = () =>
    send({
      method: "POST",
      url,
      headers: { "x-session-id": "sess_1" },
      payload: { holdId: "hold_1", guestName: "Ada", guestEmail: EMAIL },
    });

  // This route throws an AppError, so the title follows the status and the body
  // carries `code` and `instance`. A foreign hold answers like a missing one.
  it.each([
    ["missing", 404, "Not Found", "NOT_FOUND", "Hold not found."],
    ["mismatch", 404, "Not Found", "NOT_FOUND", "Hold not found."],
    ["expired", 410, "Gone", "EXPIRED", EXPIRED],
    ["conflict", 409, "Conflict", "CONFLICT", TAKEN],
    ["memberRequired", 409, "Conflict", "MEMBER_REQUIRED", MEMBER_REQUIRED],
  ] as const)("%s", async (name, status, title, code, detail) => {
    CONFIRM_REFUSALS[name]();
    expect(await book()).toEqual({
      status,
      body: problem(status, title, detail, { code, instance: url }),
    });
  });

  it("422 for a gate rejection", async () => {
    gateRefuses();
    expect(await book()).toEqual({ status: 422, body: GATE_BODY });
  });
});

describe("PATCH /public/v1/reservations/manage (modify)", () => {
  const modify = (payload: object) =>
    send({
      method: "PATCH",
      url: "/public/v1/reservations/manage",
      headers: {
        authorization: `Bearer ${generateManageToken("res_1", EMAIL)}`,
        "x-session-id": "sess_1",
      },
      payload,
    });
  const refused = (status: number, title: string, detail: string, code: string) => ({
    status,
    body: problem(status, title, detail, { code }),
  });

  it("400 with no changes", async () => {
    expect(await modify({})).toEqual(
      refused(
        400,
        "No Changes",
        "At least one field must be provided to modify",
        "NO_CHANGES_PROVIDED"
      )
    );
  });

  it("400 for a slot change without a hold", async () => {
    expect(await modify({ partySize: 4 })).toEqual(
      refused(
        400,
        "Hold Required",
        "Changing the date, time or party size requires a hold on the new slot",
        "HOLD_REQUIRED"
      )
    );
  });

  it("500 when a notes-only update is refused", async () => {
    vi.mocked(prisma.reservation.findUnique).mockResolvedValue(null);
    expect(await modify({ specialRequests: "x" })).toEqual(
      refused(500, "Update Failed", "Reservation not found", "RESERVATION_UPDATE_FAILED")
    );
  });

  it.each([
    ["missing", 404, "Hold Not Found", NOT_FOUND, "HOLD_NOT_FOUND"],
    ["mismatch", 403, "Forbidden", MISMATCH, "HOLD_SESSION_MISMATCH"],
    ["expired", 410, "Hold Expired", EXPIRED, "HOLD_EXPIRED"],
    ["conflict", 409, "Slot Unavailable", TAKEN, "SLOT_UNAVAILABLE"],
  ] as const)("a %s hold", async (name, status, title, detail, code) => {
    CONFIRM_REFUSALS[name]();
    expect(await modify({ holdId: "hold_1" })).toEqual(refused(status, title, detail, code));
  });

  it("422 for a gate rejection", async () => {
    gateRefuses();
    expect(await modify({ holdId: "hold_1" })).toEqual({ status: 422, body: GATE_BODY });
  });
});

describe("POST /public/v1/reservations/manage/rebook", () => {
  const rebook = () =>
    send({
      method: "POST",
      url: "/public/v1/reservations/manage/rebook",
      headers: { authorization: `Bearer ${generateManageToken("res_1", EMAIL)}` },
      payload: { offerId: "offer_1" },
    });
  const slotTaken = {
    status: 409,
    body: problem(
      409,
      "Slot Unavailable",
      "That time is no longer available. Please choose another."
    ),
  };

  beforeEach(() => {
    vi.mocked(app.services.reservationService.getById).mockResolvedValue({
      ...reservation,
      status: "CANCELLED",
    } as never);
    vi.mocked(defaultRebookDeps.findCancelOutcome).mockResolvedValue({
      id: "outcome_1",
      rebookedReservationId: null,
    } as never);
    vi.mocked(defaultRebookDeps.requiresDeposit).mockResolvedValue(false);
    vi.mocked(defaultRebookDeps.loadSnapshot).mockResolvedValue({
      snapshot: { timezone: "UTC" },
      venueSettings: null,
    } as never);
    vi.mocked(rebookOffers).mockReturnValue({
      kind: "offers",
      slots: [{ start: START, serviceDate: DATE }],
    } as never);
  });

  afterAll(() => {
    vi.mocked(app.services.reservationService.getById).mockResolvedValue(reservation as never);
  });

  it("422 when the venue now takes a deposit", async () => {
    vi.mocked(defaultRebookDeps.requiresDeposit).mockResolvedValue(true);
    expect(await rebook()).toEqual({
      status: 422,
      body: problem(
        422,
        "Deposit Required",
        "This venue takes a deposit for new bookings, so please choose another date and time."
      ),
    });
  });

  it("409 with a code when already rebooked", async () => {
    vi.mocked(defaultRebookDeps.findCancelOutcome).mockResolvedValue({
      id: "outcome_1",
      rebookedReservationId: "res_2",
    } as never);
    expect(await rebook()).toEqual({
      status: 409,
      body: problem(409, "Already Rebooked", "This booking has already been rebooked.", {
        code: "ALREADY_REBOOKED",
      }),
    });
  });

  it("409 when the hold is refused", async () => {
    vi.mocked(availabilityService.findBestTable).mockResolvedValue(null);
    expect(await rebook()).toEqual(slotTaken);
  });

  it("422 when the hold is gate-rejected", async () => {
    gateRefuses();
    expect(await rebook()).toEqual({ status: 422, body: GATE_BODY });
  });

  /** The hold succeeds; the confirm's slot write is what refuses. */
  const confirmRefuses = (conflict: object) => {
    slotRefuses(conflict);
    vi.mocked(bookSlot).mockResolvedValueOnce({ ok: true, value: hold } as never);
    // The rebook mints its own session id; the confirm must find the hold under it.
    vi.mocked(prisma.reservationHold.findUnique).mockImplementation((async () => ({
      ...hold,
      sessionId: vi.mocked(defaultRebookDeps.createHold).mock.lastCall?.[1],
    })) as never);
  };

  it("409 when the confirm is refused", async () => {
    confirmRefuses({ code: "CONFLICT", message: "x" });
    expect(await rebook()).toEqual(slotTaken);
  });

  it("422 when the confirm is gate-rejected", async () => {
    confirmRefuses({ code: "NOT_BOOKABLE", message: "closed", rejection: REJECTION });
    expect(await rebook()).toEqual({ status: 422, body: GATE_BODY });
  });
});
