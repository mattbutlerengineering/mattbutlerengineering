/**
 * The signed hold-to-guest token on the hosted checkout page (#13902): the server, not the
 * browser, says who the guest is.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import type { DomainServices } from "../services/domain-services.js";

const holdService = {
  getById: vi.fn(),
  getVenueId: vi.fn(),
  cleanupExpired: vi.fn(),
  extendForPayment: vi.fn(),
} as unknown as DomainServices["holdService"];
const guestService = { getById: vi.fn() } as unknown as DomainServices["guestService"];
const depositService = {
  getByHoldId: vi.fn(),
  create: vi.fn(),
} as unknown as DomainServices["depositService"];

vi.mock("../services/venue.js", () => ({
  venueService: { getById: vi.fn(), getPolicyBySlug: vi.fn(), getPolicyById: vi.fn() },
  venueGroupService: { getById: vi.fn() },
}));
vi.mock("../services/confirm-hold.js", () => ({ confirmHold: vi.fn() }));
vi.mock("../services/manage-rebook-deps.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  rebookRequiresDeposit: vi.fn(),
}));
vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue_1"),
}));
vi.mock("jose", () => ({ jwtVerify: vi.fn(), createRemoteJWKSet: vi.fn(() => vi.fn()) }));

import { venueService } from "../services/venue.js";
import { confirmHold } from "../services/confirm-hold.js";
import { rebookRequiresDeposit } from "../services/manage-rebook-deps.js";
import { generateGuestCheckoutToken } from "../services/guest-checkout-token.js";
import { resetRateLimitState } from "../middleware/public-rate-limit.js";

const inTenMinutes = () => new Date(Date.now() + 10 * 60_000).toISOString();

const guest = {
  id: "guest_1",
  venueId: "venue_1",
  name: "Ada Lovelace",
  email: "ada@example.com",
  phone: "+15550100",
};

const hold = {
  id: "hold_1",
  venueId: "venue_1",
  tableId: "table_1",
  date: "2026-06-15",
  startTime: "2026-06-15T19:00:00Z",
  endTime: "2026-06-15T21:00:00Z",
  partySize: 2,
  sessionId: "sess_1",
  expiresAt: inTenMinutes(),
  createdAt: "2026-06-15T18:50:00Z",
};

const reservation = {
  id: "res_1",
  venueId: "venue_1",
  guestId: "guest_1",
  guestName: guest.name,
  guestEmail: guest.email,
  guestPhone: guest.phone,
};

const token = (overrides: { venueId?: string; holdId?: string } = {}) =>
  generateGuestCheckoutToken(
    { venueId: "venue_1", holdId: "hold_1", guestId: "guest_1", ...overrides },
    inTenMinutes()
  );

const settings = (value: { requireEmail?: boolean; requirePhone?: boolean }) =>
  vi.mocked(venueService.getById).mockResolvedValue({ settings: value } as never);

const BASE = "/public/v1/venues/the-oak-table";

let app: FastifyInstance;

beforeAll(async () => {
  process.env.AUTH_BYPASS_IN_TESTS = "true";
  app = await buildApp({
    logger: false,
    services: { holdService, guestService, depositService },
  });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  delete process.env.AUTH_BYPASS_IN_TESTS;
});

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimitState();
  settings({});
  vi.mocked(guestService.getById).mockResolvedValue(guest as never);
  vi.mocked(holdService.getById).mockResolvedValue(hold as never);
  vi.mocked(holdService.getVenueId).mockResolvedValue("venue_1");
  vi.mocked(confirmHold).mockResolvedValue({ success: true, reservation } as never);
  vi.mocked(rebookRequiresDeposit).mockResolvedValue(false);
});

const confirm = (payload: object, guestToken?: string) =>
  app.inject({
    method: "POST",
    url: `${BASE}/holds/hold_1/confirm`,
    headers: {
      "x-session-id": "sess_1",
      ...(guestToken === undefined ? {} : { "x-guest-token": guestToken }),
    },
    payload,
  });

const confirmedDetails = () => vi.mocked(confirmHold).mock.calls[0]![0].guestDetails;

const INVALID_TOKENS: [string, () => string][] = [
  ["garbage", () => "not-a-token"],
  ["empty", () => ""],
  ["for another hold", () => token({ holdId: "hold_2" })],
  ["for another venue", () => token({ venueId: "venue_2" })],
  [
    "expired",
    () =>
      generateGuestCheckoutToken(
        { venueId: "venue_1", holdId: "hold_1", guestId: "guest_1" },
        new Date(Date.now() - 60 * 60_000).toISOString()
      ),
  ],
];

describe("confirm with a checkout guest token", () => {
  it("books the token's guest record and sends none of its contact back", async () => {
    const response = await confirm({}, token());

    expect(response.statusCode).toBe(201);
    expect(confirmedDetails()).toMatchObject({
      guestId: "guest_1",
      guestName: "Ada Lovelace",
      guestEmail: "ada@example.com",
      guestPhone: "+15550100",
    });
    expect(response.json().data).toMatchObject({
      guestName: null,
      guestEmail: null,
      guestPhone: null,
      guestId: null,
    });
    expect(response.json().manageToken).toBeUndefined();
    expect(response.body).not.toContain("ada@example.com");
  });

  it("gives a replayed confirm no contact and no manage token either (#15066)", async () => {
    vi.mocked(confirmHold).mockResolvedValueOnce({
      success: true,
      replayed: true,
      reservation: {
        id: "res_1",
        guestName: "Ada Lovelace",
        guestEmail: "ada@example.com",
        guestPhone: "+15550100",
      } as never,
    });

    const response = await confirm({}, token());

    expect(response.statusCode).toBe(201);
    expect(response.json().manageToken).toBeUndefined();
    expect(response.body).not.toContain("ada@example.com");
  });

  it("decides the deposit from the token's guest record", async () => {
    await confirm({}, token());

    expect(rebookRequiresDeposit).toHaveBeenCalledWith(
      "venue_1",
      { guestEmail: "ada@example.com", guestPhone: "+15550100" },
      guest
    );
  });

  it("never lets typed contact or a smuggled guestId replace the record", async () => {
    await confirm(
      { guestName: "Mallory", guestEmail: "m@example.com", guestId: "guest_2" },
      token()
    );

    expect(confirmedDetails()).toMatchObject({
      guestId: "guest_1",
      guestName: "Ada Lovelace",
      guestEmail: "ada@example.com",
    });
  });

  // A typed contact can read the booking (manage link, emails, texts), so a booking that uses
  // one holds nothing from the record but the guest link.
  describe.each([
    {
      lacks: "email",
      typed: { guestEmail: "typed@example.com" },
      stored: { guestEmail: "typed@example.com", guestPhone: undefined },
    },
    {
      lacks: "phone",
      typed: { guestPhone: "+15559999" },
      stored: { guestEmail: undefined, guestPhone: "+15559999" },
    },
  ])("when the record lacks a $lacks and the caller types one", ({ lacks, typed, stored }) => {
    beforeEach(() => {
      vi.mocked(guestService.getById).mockResolvedValue({ ...guest, [lacks]: null } as never);
      // The booking as stored, which the response, manage view and emails all read.
      vi.mocked(confirmHold).mockImplementation(
        async ({ guestDetails }) =>
          ({ success: true, reservation: { ...reservation, ...guestDetails } }) as never
      );
    });

    it("stores the typed name and contact, never the record's", async () => {
      const response = await confirm({ ...typed, guestName: "Typed Name" }, token());

      expect(response.statusCode).toBe(201);
      expect(confirmedDetails()).toMatchObject({
        guestId: "guest_1",
        guestName: "Typed Name",
        ...stored,
      });
      expect(response.body).not.toMatch(/Ada|ada@|5550100/);
    });

    it("leaves the name empty rather than use the record's", async () => {
      const response = await confirm(typed, token());

      expect(confirmedDetails().guestName).toBeUndefined();
      expect(response.body).not.toMatch(/Ada|ada@|5550100/);
    });
  });

  it("returns a manage token for an email the caller typed", async () => {
    vi.mocked(guestService.getById).mockResolvedValue({ ...guest, email: null } as never);
    vi.mocked(confirmHold).mockResolvedValue({ success: true, reservation } as never);

    const response = await confirm({ guestEmail: "typed@example.com" }, token());

    expect(response.json().manageToken).toEqual(expect.any(String));
  });

  it("still refuses a required contact that neither the record nor the guest supplies", async () => {
    settings({ requireEmail: true });
    vi.mocked(guestService.getById).mockResolvedValue({ ...guest, email: null } as never);

    const response = await confirm({}, token());

    expect(response.statusCode).toBe(400);
    expect(response.json().code).toBe("CONTACT_REQUIRED");
    expect(confirmHold).not.toHaveBeenCalled();
  });

  it.each(INVALID_TOKENS)("fails closed on a token that is %s", async (_label, make) => {
    const response = await confirm({}, make());

    expect(response.statusCode).toBe(403);
    expect(response.json().code).toBe("GUEST_LINK_INVALID");
    expect(confirmHold).not.toHaveBeenCalled();
  });

  it.each([
    ["in another venue", { ...guest, venueId: "venue_2" }],
    ["gone", null],
  ])("fails closed when the guest record is %s", async (_label, record) => {
    vi.mocked(guestService.getById).mockResolvedValue(record as never);

    const response = await confirm({}, token());

    expect(response.statusCode).toBe(403);
    expect(response.json().code).toBe("GUEST_LINK_INVALID");
    expect(confirmHold).not.toHaveBeenCalled();
  });

  // The record's own stored phone is not what this request typed, so a format check on it here
  // would wrongly 400 a booking the guest did nothing to cause (it was never validated on write).
  it("books the record's stored phone even if it would fail a format check", async () => {
    vi.mocked(guestService.getById).mockResolvedValue({ ...guest, phone: "123" } as never);

    const response = await confirm({}, token());

    expect(response.statusCode).toBe(201);
    expect(confirmedDetails()).toMatchObject({ guestPhone: "123" });
  });

  it("books as before without a token", async () => {
    const response = await confirm({ guestName: "Walk Up" });

    expect(response.statusCode).toBe(201);
    expect(guestService.getById).not.toHaveBeenCalled();
    expect(confirmedDetails().guestId).toBeUndefined();
    expect(response.json().data.guestName).toBe("Ada Lovelace");
  });
});

describe("hold status with a checkout guest token", () => {
  const read = (guestToken?: string) =>
    app.inject({
      method: "GET",
      url: `${BASE}/holds/hold_1`,
      headers: {
        "x-session-id": "sess_1",
        ...(guestToken === undefined ? {} : { "x-guest-token": guestToken }),
      },
    });

  it("says which required contact the record lacks, and nothing else about the guest", async () => {
    settings({ requireEmail: true, requirePhone: true });
    vi.mocked(guestService.getById).mockResolvedValue({ ...guest, phone: null } as never);

    const response = await read(token());

    expect(response.statusCode).toBe(200);
    expect(response.json().data.guestContactMissing).toEqual({ email: false, phone: true });
    expect(response.body).not.toMatch(/Ada|ada@|guest_1/);
  });

  it("adds nothing without a token", async () => {
    const response = await read();

    expect(response.json().data).not.toHaveProperty("guestContactMissing");
  });

  it("fails closed on a bad token", async () => {
    const response = await read("not-a-token");

    expect(response.statusCode).toBe(403);
    expect(response.json().code).toBe("GUEST_LINK_INVALID");
  });
});

describe("hold deposit with a checkout guest token", () => {
  const createPaymentIntent = vi.fn();
  const createCustomer = vi.fn();

  beforeAll(() => {
    app.payments.createPaymentIntent = createPaymentIntent;
    app.payments.createCustomer = createCustomer;
  });

  beforeEach(() => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValue({
      id: "venue_1",
      currencyCode: "USD",
      depositEnabled: false,
      depositType: "flat",
      depositAmountCents: 2500,
    } as never);
    createCustomer.mockResolvedValue({ id: "cus_1" });
    createPaymentIntent.mockResolvedValue({ id: "pi_1", clientSecret: "secret_1" });
    vi.mocked(holdService.getById).mockResolvedValue({
      ...hold,
      startTime: new Date(Date.now() + 24 * 60 * 60_000).toISOString(),
    } as never);
    vi.mocked(depositService.getByHoldId).mockResolvedValue(null);
    vi.mocked(depositService.create).mockResolvedValue({
      id: "dep_1",
      createdAt: new Date(),
    } as never);
    vi.mocked(holdService.extendForPayment).mockResolvedValue(hold as never);
    // Owed only by the record on file: an empty typed contact matches nobody.
    vi.mocked(rebookRequiresDeposit).mockImplementation(async (_venueId, _contact, record) =>
      Boolean(record)
    );
  });

  const pay = (guestToken?: string, typed: object = {}) =>
    app.inject({
      method: "POST",
      url: `${BASE}/deposits/payment-intent`,
      headers: {
        "x-session-id": "sess_1",
        ...(guestToken === undefined ? {} : { "x-guest-token": guestToken }),
      },
      payload: { holdId: "hold_1", ...typed },
    });

  it("charges the risky guest the token names, though the page sent no contact", async () => {
    const response = await pay(token());

    expect(response.statusCode).toBe(201);
    expect(createCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ email: "ada@example.com", name: "Ada Lovelace" })
    );
    expect(response.body).not.toContain("ada@example.com");
  });

  it("puts no record detail on a Stripe customer reached by a typed email", async () => {
    vi.mocked(guestService.getById).mockResolvedValue({ ...guest, email: null } as never);

    await pay(token(), { guestEmail: "typed@example.com" });

    expect(createCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ email: "typed@example.com", name: undefined })
    );
  });

  it("fails closed on a bad token before any Stripe call", async () => {
    const response = await pay("not-a-token");

    expect(response.statusCode).toBe(403);
    expect(response.json().code).toBe("GUEST_LINK_INVALID");
    expect(createPaymentIntent).not.toHaveBeenCalled();
  });

  it("judges an ordinary booking by what was typed", async () => {
    const response = await pay();

    expect(response.statusCode).toBe(422);
  });
});
