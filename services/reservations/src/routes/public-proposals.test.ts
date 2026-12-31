import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { buildApp } from "../app.js";
import type { FastifyInstance } from "fastify";
import type { NotificationDispatcher } from "../notifications/index.js";
import type { JobsPort } from "../transitions/ports.js";

vi.mock("jose", () => ({
  jwtVerify: vi.fn(),
  createRemoteJWKSet: vi.fn(() => vi.fn()),
}));

vi.mock("../services/public-proposal.js", () => ({
  getProposalPublicView: vi.fn(),
}));

vi.mock("../services/eventAccept.js", () => ({
  acceptProposal: vi.fn(),
  declineProposal: vi.fn(),
  onEventDepositHeld: vi.fn(),
  onEventDepositFailed: vi.fn(),
  setEventAcceptLogger: vi.fn(),
}));

import { getProposalPublicView } from "../services/public-proposal.js";
import { acceptProposal, declineProposal } from "../services/eventAccept.js";

function stubNotifications(): never {
  return {
    sendBookingConfirmation: vi.fn().mockResolvedValue(undefined),
    sendBookingReminder: vi.fn().mockResolvedValue(undefined),
    sendBookingModified: vi.fn().mockResolvedValue(undefined),
    sendBookingCancelled: vi.fn().mockResolvedValue(undefined),
    sendWinBack: vi.fn().mockResolvedValue(undefined),
  } as unknown as NotificationDispatcher as never;
}

function stubJobs(): JobsPort {
  return { schedule: vi.fn().mockResolvedValue("job"), cancel: vi.fn().mockResolvedValue(false) };
}

const TOKEN = "A".repeat(43);

const VIEW = {
  venue: { name: "The Oak Table", slug: "the-oak-table", currencyCode: "USD" },
  date: "2027-01-15",
  startTime: "18:00",
  endTime: "22:00",
  status: "SENT" as const,
  seatCount: 16,
  pricePerHeadCents: 9000,
  minimumSpendCents: null,
  depositCents: 50_000,
  arrangement: { tableIds: ["t1"] },
  floorPlan: { id: "fp1", name: "Main", layoutJson: { width: 800, height: 600 } },
  tables: [{ id: "t1", name: "T1", capacity: 8, floorPlanId: "fp1", shapeMetadata: null }],
};

describe("GET /public/v1/proposals/:token", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({
      logger: false,
      notificationPort: stubNotifications(),
      jobs: stubJobs(),
    });
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });

  const get = (token: string, remoteAddress?: string) =>
    app.inject({ method: "GET", url: `/public/v1/proposals/${token}`, remoteAddress });

  it("returns only the allow-listed fields, without an Authorization header", async () => {
    vi.mocked(getProposalPublicView).mockResolvedValue({
      kind: "ok",
      view: {
        ...VIEW,
        // Fields a leaky service could hand over; the route must drop them.
        ...({ guestEmail: "jane@example.com", notes: "internal", venueId: "v1" } as object),
      },
    });
    const res = await get(TOKEN);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: VIEW });
    expect(res.body).not.toMatch(/jane|internal|venueId/i);
    expect(getProposalPublicView).toHaveBeenCalledWith(TOKEN);
  });

  it("forwards venue.theme when present on the proposal view (#12872)", async () => {
    const theme = { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" as const };
    vi.mocked(getProposalPublicView).mockResolvedValue({
      kind: "ok",
      view: { ...VIEW, venue: { ...VIEW.venue, theme } },
    });
    const res = await get(TOKEN);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.venue.theme).toEqual(theme);
  });

  it("forwards the venue address and phone when present on the proposal view (#15172, #15403)", async () => {
    const address = {
      line1: "120 Dock Street",
      city: "Brooklyn",
      region: "NY",
      postalCode: "11201",
      country: "US",
    };
    vi.mocked(getProposalPublicView).mockResolvedValue({
      kind: "ok",
      view: { ...VIEW, venue: { ...VIEW.venue, address, phone: "555 0142" } },
    });
    expect((await get(TOKEN)).json().data.venue).toMatchObject({ address, phone: "555 0142" });
  });

  it("forwards the venue cancellation policy when present on the proposal view (#15402)", async () => {
    const cancellationPolicy = {
      freeCancellationHours: 48,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    };
    vi.mocked(getProposalPublicView).mockResolvedValue({
      kind: "ok",
      view: { ...VIEW, venue: { ...VIEW.venue, cancellationPolicy } },
    });
    expect((await get(TOKEN)).json().data.venue.cancellationPolicy).toEqual(cancellationPolicy);
  });

  it("answers 404 for an unknown or malformed token", async () => {
    vi.mocked(getProposalPublicView).mockResolvedValue({ kind: "missing" });
    const res = await get("nope");
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ status: 404 });
  });

  it("rate limits repeated token guessing with 429", async () => {
    vi.mocked(getProposalPublicView).mockResolvedValue({ kind: "missing" });
    let last = 0;
    for (let i = 0; i < 31; i += 1) {
      last = (await get(TOKEN, "10.0.0.41")).statusCode;
    }
    expect(last).toBe(429);
  });

  describe("POST /public/v1/proposals/:token/accept", () => {
    const post = (token: string) =>
      app.inject({ method: "POST", url: `/public/v1/proposals/${token}/accept` });

    it.each([
      [{ kind: "missing" }, 404],
      [{ kind: "expired" }, 410],
      [{ kind: "conflict" }, 409],
      [{ kind: "payment_unavailable" }, 502],
    ] as const)("maps %j to %i", async (outcome, status) => {
      vi.mocked(acceptProposal).mockResolvedValue(outcome);
      expect((await post(TOKEN)).statusCode).toBe(status);
    });

    it("answers ACCEPTED when no payment is needed", async () => {
      vi.mocked(acceptProposal).mockResolvedValue({ kind: "accepted" });
      const res = await post(TOKEN);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ data: { status: "ACCEPTED" } });
    });

    it("returns only the client secret and amount when a deposit is due", async () => {
      vi.mocked(acceptProposal).mockResolvedValue({
        kind: "payment_required",
        clientSecret: "pi_secret",
        depositId: "dep-internal",
        amountCents: 50_000,
        currency: "usd",
      });
      const res = await post(TOKEN);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        data: {
          status: "PAYMENT_REQUIRED",
          clientSecret: "pi_secret",
          amountCents: 50_000,
          currency: "usd",
        },
      });
    });
  });

  describe("POST /public/v1/proposals/:token/decline", () => {
    const post = (token: string, payload?: unknown) =>
      app.inject({
        method: "POST",
        url: `/public/v1/proposals/${token}/decline`,
        payload: payload as never,
      });

    it("declines with an optional guest note", async () => {
      vi.mocked(declineProposal).mockResolvedValue({ kind: "declined" });
      const res = await post(TOKEN, { note: "Can we push to 7pm?" });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ data: { status: "DECLINED" } });
      expect(declineProposal).toHaveBeenCalledWith(TOKEN, "Can we push to 7pm?", undefined, {
        requestChanges: undefined,
      });
    });

    it("passes on a request for changes (#14545)", async () => {
      vi.mocked(declineProposal).mockResolvedValue({ kind: "changes_requested" });
      const res = await post(TOKEN, { note: "7pm?", requestChanges: true });
      expect(res.json()).toEqual({ data: { status: "CHANGES_REQUESTED" } });
      expect(declineProposal).toHaveBeenCalledWith(TOKEN, "7pm?", undefined, {
        requestChanges: true,
      });
    });

    it.each([
      [{ kind: "missing" }, 404],
      [{ kind: "expired" }, 410],
      [{ kind: "conflict" }, 409],
    ] as const)("maps %j to %i", async (outcome, status) => {
      vi.mocked(declineProposal).mockResolvedValue(outcome);
      expect((await post(TOKEN, {})).statusCode).toBe(status);
    });

    it("rejects an overlong decline note with 400", async () => {
      const res = await post(TOKEN, { note: "x".repeat(1001) });
      expect(res.statusCode).toBe(400);
      expect(declineProposal).not.toHaveBeenCalled();
    });
  });
});
