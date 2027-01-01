import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import type { GuestAgentToken } from "@mbe/types";
import { buildApp } from "../app.js";
import { DuplicateGuestAgentConfirmNonceError } from "../services/guest-agent-token.js";
import { MAX_ACTIVE_HOLDS, resetRateLimitState } from "../middleware/public-rate-limit.js";
import type { NotificationDispatcher } from "../notifications/index.js";
import type { JobsPort } from "../transitions/ports.js";

vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn(),
}));

vi.mock("../services/reservation.js", () => ({
  reservationService: {
    getById: vi.fn(),
    list: vi.fn(),
    listForGuestScope: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    cancel: vi.fn(),
  },
}));

vi.mock("../services/party-came.js", () => ({ partyCame: vi.fn(async () => false) }));
vi.mock("../services/venue.js", () => ({
  venueService: { list: vi.fn(), getById: vi.fn(), getBySlug: vi.fn(), getPolicyById: vi.fn() },
  venueGroupService: {},
}));

vi.mock("../services/guest.js", () => ({
  guestService: {
    getById: vi.fn(),
    findByEmail: vi.fn(),
    findByPhone: vi.fn(),
  },
}));

vi.mock("../services/hold.js", () => ({
  holdService: {
    create: vi.fn(),
    getById: vi.fn(),
    release: vi.fn(),
  },
}));

vi.mock("../services/manage-rebook-deps.js", async () => {
  const actual = await vi.importActual("../services/manage-rebook-deps.js");
  return { ...actual, rebookRequiresDeposit: vi.fn() };
});

vi.mock("../services/confirm-hold.js", () => ({
  confirmHold: vi.fn(),
}));

vi.mock("../services/reservation-cancellation.js", () => ({
  cancelReservationWithDeposit: vi.fn(),
}));

// No event: an ordinary booking. #15576's cancellation-fee-quote tests override these.
vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      reservation: { findUnique: vi.fn(async () => ({ eventId: null })) },
      eventProposal: { findFirst: vi.fn(async () => null) },
    },
  });
});

vi.mock("../services/reservation-modification.js", async () => {
  const actual = await vi.importActual("../services/reservation-modification.js");
  return { ...actual, modifyReservation: vi.fn() };
});

import { resolveVenueId } from "../services/resolve-venue.js";
import { reservationService } from "../services/reservation.js";
import { partyCame } from "../services/party-came.js";
import { venueService } from "../services/venue.js";
import { guestService } from "../services/guest.js";
import { holdService } from "../services/hold.js";
import { rebookRequiresDeposit } from "../services/manage-rebook-deps.js";
import { confirmHold } from "../services/confirm-hold.js";
import { cancelReservationWithDeposit } from "../services/reservation-cancellation.js";
import { modifyReservation } from "../services/reservation-modification.js";
import { prisma } from "../services/database.js";

const INTERNAL_SECRET = "test-internal-service-secret";
const RAW_TOKEN = "mbe_gat_abcdefghijklmnopqrstuvwxyz0123456789abc";

const authHeaders = {
  "x-internal-service-token": INTERNAL_SECRET,
  authorization: `Bearer ${RAW_TOKEN}`,
};

const baseToken: GuestAgentToken = {
  id: "gat_1",
  venueId: "venue_1",
  guestId: "guest_1",
  prefix: "mbe_gat_abcd",
  label: "Dining Assistant",
  maxPartySize: 4,
  maxDepositCents: 10_000,
  shareDietary: true,
  allowCancel: true,
  expiresAt: null,
  revokedAt: null,
  lastUsedAt: null,
  createdAt: "2026-12-25T00:00:00.000Z",
  updatedAt: "2026-12-25T00:00:00.000Z",
};

const baseGuest = {
  id: "guest_1",
  venueId: "venue_1",
  name: "Ada Lovelace",
  email: "ada@example.com",
  phone: "+15550002222",
  dietaryRestrictions: ["peanut allergy", "vegetarian"],
};

const baseReservation = {
  id: "res_1",
  venueId: "venue_1",
  guestId: "guest_1",
  date: "2099-12-30",
  startTime: "2099-12-30T19:00:00.000Z",
  endTime: "2099-12-30T21:00:00.000Z",
  partySize: 2,
  status: "CONFIRMED",
  occasion: null,
  seatingPreference: null,
  notes: null,
  guestName: "Ada Lovelace",
  guestEmail: "ada@example.com",
  guestPhone: "+15550002222",
  userId: null,
  tableId: "table_1",
  table: { name: "T1" },
  createdAt: "2026-12-24T00:00:00.000Z",
  updatedAt: "2026-12-24T00:00:00.000Z",
};

const baseHold = {
  id: "hold_1",
  venueId: "venue_1",
  tableId: "table_1",
  date: "2099-12-30",
  startTime: "2099-12-30T19:00:00.000Z",
  endTime: "2099-12-30T21:00:00.000Z",
  partySize: 2,
  sessionId: "sess_1",
  expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  createdAt: new Date().toISOString(),
  upgradeFeeCents: null,
};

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
  return {
    schedule: vi.fn().mockResolvedValue("job"),
    cancel: vi.fn().mockResolvedValue(false),
  };
}

describe("internal guest-agent routes (#13692, #13693)", () => {
  let app: FastifyInstance;
  const guestTokens = {
    mint: vi.fn(),
    list: vi.fn(),
    verify: vi.fn(),
    revoke: vi.fn(),
    recordAudit: vi.fn(),
    recordAuditStatus: vi.fn(),
    releaseConfirmNonce: vi.fn(),
  };
  const slotAlertService = {
    createAlert: vi.fn(),
  };
  const depositService = {
    getByReservationId: vi.fn(),
    getById: vi.fn(),
    getByHoldId: vi.fn(),
    refund: vi.fn(),
    findGuestSavedPaymentMethod: vi.fn(),
    create: vi.fn(),
    hold: vi.fn(),
  };
  const payments = {
    chargeOffSession: vi.fn(),
    cancelPaymentIntent: vi.fn(),
  };

  beforeAll(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.INTERNAL_SERVICE_TOKEN = INTERNAL_SECRET;
    app = await buildApp({
      logger: false,
      notificationPort: stubNotifications(),
      jobs: stubJobs(),
      payments: payments as never,
      services: {
        guestAgentTokenService: guestTokens as never,
        slotAlertService: slotAlertService as never,
        depositService: depositService as never,
      },
    });
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimitState();
    process.env.INTERNAL_SERVICE_TOKEN = INTERNAL_SECRET;
    vi.mocked(resolveVenueId).mockResolvedValue("venue_1");
    guestTokens.verify.mockResolvedValue({ ok: true, token: baseToken });
    guestTokens.recordAudit.mockResolvedValue("audit_1");
    guestTokens.recordAuditStatus.mockResolvedValue(undefined);
    guestTokens.releaseConfirmNonce.mockResolvedValue(undefined);
    vi.mocked(venueService.getPolicyById).mockResolvedValue({
      id: "venue_1",
      slug: "the-oak-table",
      currencyCode: "USD",
      depositEnabled: false,
      depositType: null,
      depositAmountCents: null,
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    });
    vi.mocked(guestService.getById).mockResolvedValue(baseGuest as never);
    vi.mocked(rebookRequiresDeposit).mockResolvedValue(false);
    vi.mocked(depositService.getByReservationId).mockResolvedValue(null);
    process.env.GUEST_AGENT_CHECKOUT_BASE_URL = "https://book.example.test";
  });

  afterAll(async () => {
    await app.close();
  });

  it.each(["7pm", "19:00", "2099-12-30"])(
    "refuses a hold time of %s with 400 and an audit row",
    async (time) => {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/internal/guest-agent/holds",
        headers: authHeaders,
        payload: { date: "2099-12-30", time, partySize: 2 },
      });

      expect(res.statusCode).toBe(400);
      expect(holdService.create).not.toHaveBeenCalled();
      expect(guestTokens.recordAudit).toHaveBeenCalledWith(
        expect.objectContaining({ tool: "preview_and_hold", statusCode: 400 })
      );
    }
  );

  it("lists through a scope-filtered query for the token's { venueId, guestId }", async () => {
    vi.mocked(reservationService.listForGuestScope).mockResolvedValueOnce([
      baseReservation,
    ] as never);

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/internal/guest-agent/reservations?scope=upcoming&limit=10",
      headers: authHeaders,
    });

    expect(res.statusCode).toBe(200);
    expect(reservationService.listForGuestScope).toHaveBeenCalledWith({
      venueId: "venue_1",
      guestId: "guest_1",
      scope: "upcoming",
      limit: 10,
      now: expect.any(Date),
    });
    expect(res.json().data.map((r: { id: string }) => r.id)).toEqual(["res_1"]);
  });

  it("creates a hold, rejects tableId/combinationId/sectionId/experienceId via holdService, and enforces maxPartySize and maxDepositCents", async () => {
    const overParty = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/holds",
      headers: authHeaders,
      payload: { date: "2099-12-30", time: "2099-12-30T19:00:00.000Z", partySize: 6 },
    });
    expect(overParty.statusCode).toBe(403);
    expect(overParty.json().code).toBe("PARTY_SIZE_EXCEEDED");
    expect(holdService.create).not.toHaveBeenCalled();
    expect(guestTokens.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ tool: "preview_and_hold", statusCode: 403 })
    );

    vi.mocked(rebookRequiresDeposit).mockResolvedValueOnce(true);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce({
      id: "venue_1",
      slug: "the-oak-table",
      currencyCode: "USD",
      depositEnabled: true,
      depositType: "per_person",
      depositAmountCents: 6_000,
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    });
    const overDeposit = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/holds",
      headers: authHeaders,
      payload: { date: "2099-12-30", time: "2099-12-30T19:00:00.000Z", partySize: 2 },
    });
    expect(overDeposit.statusCode).toBe(403);
    expect(overDeposit.json().code).toBe("DEPOSIT_EXCEEDED");

    vi.mocked(holdService.create).mockResolvedValueOnce({
      success: true,
      hold: baseHold,
    } as never);
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/holds",
      headers: authHeaders,
      payload: {
        date: "2099-12-30",
        time: "2099-12-30T19:00:00.000Z",
        partySize: 2,
        tableId: "table_1",
        combinationId: "combo_1",
        sectionId: "sec_1",
        experienceId: "exp_1",
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data.hold.id).toBe("hold_1");
    expect(guestTokens.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ tool: "preview_and_hold", statusCode: 201 })
    );
  });

  it("confirms hold with source=guest_agent, attaches dietaryRestrictions only when shareDietary=true, and rejects foreign holdId / mismatched sessionId / replayed confirmNonce", async () => {
    vi.mocked(holdService.getById).mockResolvedValueOnce({
      ...baseHold,
      venueId: "venue_other",
    } as never);
    const foreignHold = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/holds/confirm",
      headers: authHeaders,
      payload: { holdId: "hold_foreign", sessionId: "sess_1", confirmNonce: "nonce_foreign" },
    });
    expect(foreignHold.statusCode).toBe(404);

    vi.mocked(holdService.getById).mockResolvedValueOnce(baseHold as never);
    const badSession = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/holds/confirm",
      headers: authHeaders,
      payload: { holdId: "hold_1", sessionId: "wrong_sess", confirmNonce: "nonce_bad_sess" },
    });
    expect(badSession.statusCode).toBe(403);
    expect(badSession.json().code).toBe("HOLD_SESSION_MISMATCH");

    vi.mocked(holdService.getById).mockResolvedValueOnce(baseHold as never);
    vi.mocked(confirmHold).mockResolvedValueOnce({
      success: true,
      reservation: { ...baseReservation, source: "guest_agent" },
    } as never);
    const withDietary = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/holds/confirm",
      headers: authHeaders,
      payload: { holdId: "hold_1", sessionId: "sess_1", confirmNonce: "nonce_diet_true" },
    });
    expect(withDietary.statusCode).toBe(201);
    expect(confirmHold).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "guest_agent",
        guestDetails: expect.objectContaining({
          guestId: "guest_1",
          notes: "Dietary restrictions: peanut allergy, vegetarian",
        }),
      })
    );
    expect(withDietary.json().data.dietaryShared).toBe(true);

    guestTokens.verify.mockResolvedValueOnce({
      ok: true,
      token: { ...baseToken, shareDietary: false },
    });
    vi.mocked(holdService.getById).mockResolvedValueOnce(baseHold as never);
    vi.mocked(confirmHold).mockResolvedValueOnce({
      success: true,
      reservation: { ...baseReservation, source: "guest_agent" },
    } as never);
    const withoutDietary = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/holds/confirm",
      headers: authHeaders,
      payload: { holdId: "hold_1", sessionId: "sess_1", confirmNonce: "nonce_diet_false" },
    });
    expect(withoutDietary.statusCode).toBe(201);
    expect(confirmHold).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: "guest_agent",
        guestDetails: expect.objectContaining({ notes: undefined }),
      })
    );
    expect(withoutDietary.json().data.dietaryShared).toBe(false);
    expect(withoutDietary.json().data.dietaryRestrictions).toBeUndefined();

    guestTokens.recordAudit.mockRejectedValueOnce(new DuplicateGuestAgentConfirmNonceError());
    const replayed = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/holds/confirm",
      headers: authHeaders,
      payload: { holdId: "hold_1", sessionId: "sess_1", confirmNonce: "nonce_diet_true" },
    });
    expect(replayed.statusCode).toBe(409);
    expect(replayed.json().code).toBe("CONFIRM_NONCE_REUSED");
  });

  it.each([
    ["held", 5_000, "refund_full"],
    // Money already put towards the meal stays there.
    ["applied", 0, "forfeit"],
  ])(
    "quotes no fee once the party has sat down, deposit %s (#15086)",
    async (status, refundAmountCents, depositAction) => {
      vi.mocked(reservationService.getById).mockResolvedValue({
        ...baseReservation,
        startTime: new Date(Date.now() - 60 * 60_000).toISOString(),
      } as never);
      vi.mocked(venueService.getPolicyById).mockResolvedValueOnce({
        freeCancellationHours: 24,
        lateCancellationFeePercent: 100,
        noShowFeePercent: 100,
        currencyCode: "USD",
      } as never);
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
        id: "dep_1",
        amountCents: 5_000,
        status,
      } as never);
      vi.mocked(partyCame).mockResolvedValueOnce(true);

      const preview = await app.inject({
        method: "POST",
        url: "/api/v1/internal/guest-agent/reservations/res_1/preview",
        headers: authHeaders,
        payload: { action: "cancel", holdId: "hold_1", sessionId: "sess_1" },
      });

      expect(preview.json().data.cancellationFee).toMatchObject({
        feeAmountCents: 0,
        refundAmountCents,
        depositAction,
      });
    }
  );

  it.each([
    ["applied", 4_000, 1_000, 0],
    ["applied", 1_000, 2_500, 1_500],
    ["applied", 5_000, 0, 0],
    // Nothing is held any more, so a cancel moves no money.
    ["refunded", null, 0, 0],
  ])(
    "quotes only what is left of a deposit that is %s with %s cents refunded (#15376)",
    async (status, postCaptureRefundCents, feeAmountCents, refundAmountCents) => {
      vi.mocked(reservationService.getById).mockResolvedValue({
        ...baseReservation,
        startTime: new Date(Date.now() + 60 * 60_000).toISOString(),
      } as never);
      vi.mocked(venueService.getPolicyById).mockResolvedValueOnce({
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
        currencyCode: "USD",
      } as never);
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
        id: "dep_1",
        amountCents: 5_000,
        status,
        postCaptureRefundCents,
      } as never);

      const preview = await app.inject({
        method: "POST",
        url: "/api/v1/internal/guest-agent/reservations/res_1/preview",
        headers: authHeaders,
        payload: { action: "cancel", holdId: "hold_1", sessionId: "sess_1" },
      });

      expect(preview.json().data.cancellationFee).toMatchObject({
        feeAmountCents,
        refundAmountCents,
      });
    }
  );

  it.each([
    // The fee was taken but its refund never went out: a retry sends that refund, whatever the time.
    [
      "a late fee left half done",
      { status: "partial_refunded", feeAmountCents: 2_500, refundAmountCents: 2_500 },
      24,
      false,
      { feeAmountCents: 2_500, refundAmountCents: 2_500, depositAction: "refund_partial" },
    ],
    [
      "a late fee left half done before the party sat down",
      { status: "partial_refunded", feeAmountCents: 2_500, refundAmountCents: 2_500 },
      24,
      true,
      { feeAmountCents: 2_500, refundAmountCents: 2_500 },
    ],
    [
      "a visit that already paid its upgrade fee",
      { status: "partial_refunded", refundAmountCents: 4_000, upgradeFeeChargedCents: 1_000 },
      24,
      true,
      { feeAmountCents: 0, refundAmountCents: 0 },
    ],
    [
      "a venue with no cancellation terms",
      { status: "held" },
      null,
      false,
      { feeAmountCents: 0, refundAmountCents: 5_000, depositAction: "refund_full" },
    ],
  ])(
    "quotes the refund a cancel sends for %s (#15376)",
    async (_name, deposit, freeCancellationHours, came, expected) => {
      vi.mocked(reservationService.getById).mockResolvedValue({
        ...baseReservation,
        startTime: new Date(Date.now() + 48 * 60 * 60_000).toISOString(),
      } as never);
      vi.mocked(venueService.getPolicyById).mockResolvedValueOnce({
        freeCancellationHours,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
        currencyCode: "USD",
      } as never);
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
        id: "dep_1",
        amountCents: 5_000,
        ...deposit,
      } as never);
      vi.mocked(partyCame).mockResolvedValueOnce(came);

      const preview = await app.inject({
        method: "POST",
        url: "/api/v1/internal/guest-agent/reservations/res_1/preview",
        headers: authHeaders,
        payload: { action: "cancel", holdId: "hold_1", sessionId: "sess_1" },
      });

      expect(preview.json().data.cancellationFee).toMatchObject(expected);
    }
  );

  // A kept deposit on a booking still active: an earlier cancel stopped half way.
  it.each([
    ["forfeited", 0, 5_000, "forfeit"],
    ["forfeited", 1_000, 4_000, "forfeit"],
    ["uncollectable", 0, 0, "refund_full"],
    ["pending", 0, 0, "refund_full"],
  ])(
    "quotes what is kept of a %s deposit with %s cents refunded (#15387)",
    async (status, postCaptureRefundCents, feeAmountCents, depositAction) => {
      vi.mocked(reservationService.getById).mockResolvedValue(baseReservation as never);
      vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
        id: "dep_1",
        amountCents: 5_000,
        status,
        postCaptureRefundCents,
      } as never);

      const preview = await app.inject({
        method: "POST",
        url: "/api/v1/internal/guest-agent/reservations/res_1/preview",
        headers: authHeaders,
        payload: { action: "cancel", holdId: "hold_1", sessionId: "sess_1" },
      });

      expect(preview.json().data.cancellationFee).toMatchObject({
        feeAmountCents,
        refundAmountCents: 0,
        depositAction,
      });
    }
  );

  it("quotes the cancellation fee by the accepted event terms, not the venue's policy today (#15576)", async () => {
    // The guest accepted a Big Table proposal disclosing a 50% late-cancellation
    // fee (#15534's acceptedTerms). The venue has since raised its policy to a
    // full 100% fee — the chat agent's quote must still reflect the 50% the
    // guest actually agreed to, matching what cancelReservationWithDeposit will
    // really charge.
    vi.mocked(reservationService.getById).mockResolvedValue({
      ...baseReservation,
      startTime: new Date(Date.now() + 60 * 60_000).toISOString(),
    } as never);
    vi.mocked(venueService.getPolicyById).mockResolvedValueOnce({
      freeCancellationHours: 24,
      lateCancellationFeePercent: 100,
      noShowFeePercent: 100,
      currencyCode: "USD",
    } as never);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      id: "dep_1",
      amountCents: 10_000,
      status: "held",
    } as never);
    vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce({ eventId: "evt_1" } as never);
    vi.mocked(prisma.eventProposal.findFirst).mockResolvedValueOnce({
      acceptedTerms: {
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
      },
    } as never);

    const preview = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/reservations/res_1/preview",
      headers: authHeaders,
      payload: { action: "cancel", holdId: "hold_1", sessionId: "sess_1" },
    });

    // 50% of 10000 cents = 5000 fee, 5000 refunded — the accepted terms, not
    // today's 100% venue policy, which would quote a full forfeit.
    expect(preview.json().data.cancellationFee).toMatchObject({
      feeAmountCents: 5_000,
      refundAmountCents: 5_000,
    });
  });

  it("previews cancellation fee, enforces allowCancel, and executes cancel/modify with holdId and sessionId", async () => {
    vi.mocked(reservationService.getById).mockResolvedValue(baseReservation as never);
    vi.mocked(holdService.getById).mockResolvedValue({ ...baseHold, partySize: 3 } as never);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce({
      id: "dep_1",
      amountCents: 5_000,
      status: "held",
    } as never);

    const preview = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/reservations/res_1/preview",
      headers: authHeaders,
      payload: { action: "cancel", holdId: "hold_1", sessionId: "sess_1" },
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().data.cancellationFee.depositAmountCents).toBe(5_000);

    guestTokens.verify.mockResolvedValueOnce({
      ok: true,
      token: { ...baseToken, allowCancel: false },
    });
    const refusedCancel = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/reservations/res_1/modify-or-cancel",
      headers: authHeaders,
      payload: { action: "cancel", confirmNonce: "nonce_cancel_refused" },
    });
    expect(refusedCancel.statusCode).toBe(403);
    expect(refusedCancel.json().code).toBe("CANCEL_NOT_ALLOWED");
    expect(cancelReservationWithDeposit).not.toHaveBeenCalled();

    vi.mocked(modifyReservation).mockResolvedValueOnce({
      success: true,
      reservation: { ...baseReservation, partySize: 3 },
    } as never);
    const modified = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/reservations/res_1/modify-or-cancel",
      headers: authHeaders,
      payload: {
        action: "modify",
        confirmNonce: "nonce_modify_1",
        partySize: 3,
        holdId: "hold_1",
        sessionId: "sess_1",
      },
    });
    expect(modified.statusCode).toBe(200);
    expect(modifyReservation).toHaveBeenCalledWith(
      expect.anything(),
      { partySize: 3 },
      expect.anything(),
      { holdId: "hold_1", sessionId: "sess_1" },
      expect.anything()
    );
  });

  it("subscribes to slot alerts and records non-PII audit rows", async () => {
    slotAlertService.createAlert.mockResolvedValueOnce({
      ok: true,
      deduplicated: false,
      alert: {
        id: "alert_1",
        date: "2099-12-30",
        windowStartMin: 1140,
        windowEndMin: 1260,
        partySize: 2,
        status: "WAITING",
        createdAt: new Date("2026-12-25T12:00:00.000Z"),
      },
    });

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/slot-alerts",
      headers: authHeaders,
      payload: {
        date: "2099-12-30",
        windowStartMin: 1140,
        windowEndMin: 1260,
        partySize: 2,
        confirmNonce: "nonce_alert_1",
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data.id).toBe("alert_1");
    expect(guestTokens.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ tool: "join_slot_alert", confirmNonce: "nonce_alert_1" })
    );
    expect(guestTokens.recordAuditStatus).toHaveBeenCalledWith("venue_1", "audit_1", 201);

    const audit = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/audit",
      headers: authHeaders,
      payload: { tool: "confirm_booking", statusCode: 400 },
    });
    expect(audit.statusCode).toBe(204);
  });

  it("refuses a slot alert for a phone-only guest while SMS is off (#14089)", async () => {
    vi.mocked(guestService.getById).mockResolvedValueOnce({
      id: "guest_1",
      venueId: "venue_1",
      name: "Pat",
      email: null,
      phone: "+15551234567",
    } as never);
    slotAlertService.createAlert.mockClear();

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/slot-alerts",
      headers: authHeaders,
      payload: {
        date: "2099-12-30",
        windowStartMin: 1140,
        windowEndMin: 1260,
        partySize: 2,
        confirmNonce: "nonce_alert_2",
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("CONTACT_REQUIRED");
    expect(slotAlertService.createAlert).not.toHaveBeenCalled();
  });

  const post = (url: string, payload: Record<string, unknown>, headers = authHeaders) =>
    app.inject({
      method: "POST",
      url: `/api/v1/internal/guest-agent${url}`,
      headers,
      payload,
    });

  const modifyCalls = [
    ["/reservations/res_1/preview", {}],
    ["/reservations/res_1/modify-or-cancel", { confirmNonce: "nonce_hold_mandate" }],
  ] as const;

  it.each(modifyCalls)("validates the mandate on the held slot at %s", async (url, extra) => {
    vi.mocked(reservationService.getById).mockResolvedValue(baseReservation as never);
    const payload = {
      action: "modify",
      partySize: 2,
      holdId: "hold_1",
      sessionId: "sess_1",
      ...extra,
    };

    vi.mocked(holdService.getById).mockResolvedValueOnce({ ...baseHold, partySize: 8 } as never);
    const overParty = await post(url, payload);
    expect(overParty.statusCode).toBe(403);
    expect(overParty.json().code).toBe("PARTY_SIZE_EXCEEDED");

    vi.mocked(holdService.getById).mockResolvedValueOnce({
      ...baseHold,
      upgradeFeeCents: 20_000,
    } as never);
    const overDeposit = await post(url, payload);
    expect(overDeposit.statusCode).toBe(403);
    expect(overDeposit.json().code).toBe("DEPOSIT_EXCEEDED");

    vi.mocked(holdService.getById).mockResolvedValueOnce({
      ...baseHold,
      venueId: "venue_2",
    } as never);
    expect((await post(url, payload)).json().code).toBe("HOLD_NOT_FOUND");

    vi.mocked(holdService.getById).mockResolvedValueOnce(baseHold as never);
    expect((await post(url, { ...payload, sessionId: "nope" })).json().code).toBe(
      "HOLD_SESSION_MISMATCH"
    );

    vi.mocked(holdService.getById).mockResolvedValueOnce(null);
    const expired = await post(url, payload);
    expect(expired.statusCode).toBe(410);
    expect(expired.json().code).toBe("HOLD_EXPIRED");

    expect(modifyReservation).not.toHaveBeenCalled();
  });

  it("previews the held slot, not the requested party size", async () => {
    vi.mocked(reservationService.getById).mockResolvedValue(baseReservation as never);
    vi.mocked(holdService.getById).mockResolvedValueOnce({
      ...baseHold,
      startTime: "2099-12-30T20:00:00.000Z",
      partySize: 3,
    } as never);

    const res = await post("/reservations/res_1/preview", {
      action: "modify",
      partySize: 2,
      holdId: "hold_1",
      sessionId: "sess_1",
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.proposedChanges).toMatchObject({
      date: "2099-12-30",
      startTime: "2099-12-30T20:00:00.000Z",
      endTime: "2099-12-30T21:00:00.000Z",
      partySize: 3,
    });
  });

  it("refuses a party-size change without a hold at preview, with the reason", async () => {
    vi.mocked(reservationService.getById).mockResolvedValue(baseReservation as never);

    const res = await post("/reservations/res_1/preview", { action: "modify", partySize: 3 });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("HOLD_REQUIRED");
    expect(res.json().detail).toContain("preview_and_hold");
  });

  it("passes occasion and seatingPreference through to the modification", async () => {
    vi.mocked(reservationService.getById).mockResolvedValue(baseReservation as never);
    vi.mocked(modifyReservation).mockResolvedValueOnce({
      success: true,
      reservation: baseReservation,
    } as never);

    const res = await post("/reservations/res_1/modify-or-cancel", {
      action: "modify",
      confirmNonce: "nonce_prefs",
      occasion: "birthday",
      seatingPreference: "patio",
    });

    expect(res.statusCode).toBe(200);
    expect(vi.mocked(modifyReservation).mock.calls[0]![1]).toEqual({
      occasion: "birthday",
      seatingPreference: "patio",
    });
  });

  it("keeps the dietary restrictions line when notes are edited", async () => {
    vi.mocked(reservationService.getById).mockResolvedValue({
      ...baseReservation,
      notes: "Old note\nDietary restrictions: peanut allergy",
    } as never);
    vi.mocked(modifyReservation).mockResolvedValueOnce({
      success: true,
      reservation: baseReservation,
    } as never);

    await post("/reservations/res_1/modify-or-cancel", {
      action: "modify",
      confirmNonce: "nonce_notes",
      notes: "Running late",
    });

    expect(vi.mocked(modifyReservation).mock.calls[0]![1]).toEqual({
      specialRequests: "Running late\nDietary restrictions: peanut allergy",
    });
  });

  it.each([
    ["/reservations/res_1/preview", {}],
    ["/reservations/res_1/modify-or-cancel", { confirmNonce: "nonce_over" }],
  ])("refuses to cancel a booking that is over: %s (#14648)", async (path, extra) => {
    vi.mocked(reservationService.getById).mockResolvedValue({
      ...baseReservation,
      startTime: new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
      endTime: new Date(Date.now() - 60 * 60_000).toISOString(),
    } as never);

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/internal/guest-agent${path}`,
      headers: authHeaders,
      payload: { action: "cancel", ...extra },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: "RESERVATION_CLOSED",
      detail: "This reservation is over. To come again, make a new booking.",
    });
  });

  it.each([
    ["confirm_booking", "/holds/confirm", { holdId: "hold_1", sessionId: "sess_1" }],
    ["modify_or_cancel_reservation", "/reservations/res_1/modify-or-cancel", { action: "cancel" }],
    [
      "join_slot_alert",
      "/slot-alerts",
      { date: "2099-12-30", windowStartMin: 1140, windowEndMin: 1260, partySize: 2 },
    ],
  ])("records an audit row when a %s nonce is replayed", async (tool, url, payload) => {
    guestTokens.recordAudit.mockRejectedValueOnce(new DuplicateGuestAgentConfirmNonceError());

    const res = await post(url, { ...payload, confirmNonce: "nonce_used" });

    expect(res.statusCode).toBe(409);
    expect(guestTokens.recordAudit).toHaveBeenLastCalledWith(
      expect.objectContaining({ tool, confirmNonce: null, statusCode: 409 })
    );
    expect(slotAlertService.createAlert).not.toHaveBeenCalled();
  });

  describe("deposit mandate at confirm (#13694)", () => {
    const paidHold = { ...baseHold, upgradeFeeCents: 5_000 };

    beforeEach(() => {
      vi.mocked(holdService.getById).mockResolvedValue(paidHold as never);
      vi.mocked(depositService.getByHoldId).mockResolvedValue(null);
      depositService.getById.mockResolvedValue(null);
    });

    const confirm = (nonce: string) =>
      post("/holds/confirm", { holdId: "hold_1", sessionId: "sess_1", confirmNonce: nonce });

    it("returns a hosted checkout link, releases the confirm nonce, and never confirms when no card is saved", async () => {
      depositService.findGuestSavedPaymentMethod.mockResolvedValueOnce(null);

      const res = await confirm("nonce_no_card");

      expect(res.statusCode).toBe(402);
      expect(res.json().code).toBe("DEPOSIT_CHECKOUT_REQUIRED");
      expect(res.json().checkoutUrl).toContain("https://book.example.test");
      expect(res.json().checkoutUrl).toContain("/book/the-oak-table/checkout?holdId=hold_1");
      expect(res.json().checkoutUrl).toContain("#session=sess_1");
      // #13902: the guest token rides in the fragment too, never in the query string.
      const url = new URL(res.json().checkoutUrl);
      expect([...url.searchParams.keys()]).toEqual(["holdId"]);
      expect(new URLSearchParams(url.hash.slice(1)).get("guest")).toMatch(/^gc1\./);
      expect(guestTokens.releaseConfirmNonce).toHaveBeenCalledWith("venue_1", "audit_1", 402);
      expect(guestTokens.recordAuditStatus).not.toHaveBeenCalled();
      expect(depositService.findGuestSavedPaymentMethod).toHaveBeenCalledWith("venue_1", "guest_1");
      expect(payments.chargeOffSession).not.toHaveBeenCalled();
      expect(confirmHold).not.toHaveBeenCalled();
    });

    it("authorizes the saved card off-session, records the held deposit, then confirms", async () => {
      depositService.findGuestSavedPaymentMethod.mockResolvedValueOnce({
        customerId: "cus_1",
        paymentMethodId: "pm_1",
      });
      payments.chargeOffSession.mockResolvedValueOnce({ id: "pi_1", status: "requires_capture" });
      depositService.create.mockResolvedValueOnce({ id: "dep_1" });
      vi.mocked(confirmHold).mockResolvedValueOnce({
        success: true,
        reservation: baseReservation,
      } as never);

      const res = await confirm("nonce_saved_card");

      expect(res.statusCode).toBe(201);
      expect(payments.chargeOffSession).toHaveBeenCalledWith(
        expect.objectContaining({ amountCents: 5_000, captureMethod: "manual" })
      );
      expect(depositService.create).toHaveBeenCalledWith(
        expect.objectContaining({ holdId: "hold_1", stripePaymentIntentId: "pi_1" })
      );
      expect(depositService.hold).toHaveBeenCalledWith("dep_1", "pi_1");
      expect(confirmHold).toHaveBeenCalledTimes(1);
    });

    it("falls back to hosted checkout on 3DS and releases the confirm nonce", async () => {
      depositService.findGuestSavedPaymentMethod.mockResolvedValueOnce({
        customerId: "cus_1",
        paymentMethodId: "pm_1",
      });
      payments.chargeOffSession.mockResolvedValueOnce({ id: "pi_3ds", status: "requires_action" });

      const res = await confirm("nonce_3ds");

      expect(res.statusCode).toBe(402);
      expect(res.json().code).toBe("DEPOSIT_CHECKOUT_REQUIRED");
      expect(guestTokens.releaseConfirmNonce).toHaveBeenCalledWith("venue_1", "audit_1", 402);
      expect(guestTokens.recordAuditStatus).not.toHaveBeenCalled();
      expect(payments.cancelPaymentIntent).toHaveBeenCalledWith(
        "pi_3ds",
        "guest-agent-hold-hold_1:void"
      );
      expect(depositService.create).not.toHaveBeenCalled();
      expect(confirmHold).not.toHaveBeenCalled();
    });

    it("releases the confirm nonce when hosted checkout is unavailable", async () => {
      const saved = process.env.GUEST_AGENT_CHECKOUT_BASE_URL;
      delete process.env.GUEST_AGENT_CHECKOUT_BASE_URL;
      try {
        depositService.findGuestSavedPaymentMethod.mockResolvedValueOnce(null);

        const res = await confirm("nonce_no_checkout");

        expect(res.statusCode).toBe(503);
        expect(res.json().title).toBe("Checkout Unavailable");
        expect(guestTokens.releaseConfirmNonce).toHaveBeenCalledWith("venue_1", "audit_1", 503);
        expect(guestTokens.recordAuditStatus).not.toHaveBeenCalled();
      } finally {
        process.env.GUEST_AGENT_CHECKOUT_BASE_URL = saved;
      }
    });

    it("voids an authorized manual-capture PaymentIntent when confirmHold returns 409", async () => {
      depositService.findGuestSavedPaymentMethod.mockResolvedValueOnce({
        customerId: "cus_1",
        paymentMethodId: "pm_1",
      });
      payments.chargeOffSession.mockResolvedValueOnce({ id: "pi_409", status: "requires_capture" });
      depositService.create.mockResolvedValueOnce({ id: "dep_409" });
      depositService.getById.mockResolvedValueOnce(null);
      vi.mocked(confirmHold).mockResolvedValueOnce({
        success: false,
        refusal: { kind: "unavailable", detail: "Slot taken" },
      } as never);

      const res = await confirm("nonce_409");

      expect(res.statusCode).toBe(409);
      expect(payments.cancelPaymentIntent).toHaveBeenCalledWith(
        "pi_409",
        "guest-agent-hold-hold_1:confirm-rollback"
      );
    });

    it("voids an authorized PaymentIntent via holdDepositVoider when the deposit row is still unlinked", async () => {
      depositService.findGuestSavedPaymentMethod.mockResolvedValueOnce({
        customerId: "cus_1",
        paymentMethodId: "pm_1",
      });
      payments.chargeOffSession.mockResolvedValueOnce({
        id: "pi_held",
        status: "requires_capture",
      });
      depositService.create.mockResolvedValueOnce({ id: "dep_held" });
      depositService.getById.mockResolvedValue({
        id: "dep_held",
        reservationId: null,
        status: "held",
        stripePaymentIntentId: "pi_held",
      });
      depositService.refund.mockResolvedValueOnce({ id: "dep_held", status: "refunded" });
      vi.mocked(confirmHold).mockResolvedValueOnce({
        success: false,
        refusal: { kind: "unavailable", detail: "Slot taken" },
      } as never);

      const res = await confirm("nonce_held_409");

      expect(res.statusCode).toBe(409);
      expect(depositService.refund).toHaveBeenCalledWith("dep_held", { onlyUnlinked: true });
    });

    it("voids an authorized PaymentIntent without masking the original error when confirmHold throws or cancel fails", async () => {
      depositService.findGuestSavedPaymentMethod.mockResolvedValueOnce({
        customerId: "cus_1",
        paymentMethodId: "pm_1",
      });
      payments.chargeOffSession.mockResolvedValueOnce({
        id: "pi_throw",
        status: "requires_capture",
      });
      depositService.create.mockResolvedValueOnce({ id: "dep_throw" });
      depositService.getById.mockResolvedValueOnce(null);
      payments.cancelPaymentIntent.mockRejectedValueOnce(new Error("stripe down"));
      vi.mocked(confirmHold).mockRejectedValueOnce(new Error("db exploded"));

      const res = await confirm("nonce_throw");

      expect(res.statusCode).toBe(500);
      expect(payments.cancelPaymentIntent).toHaveBeenCalledWith(
        "pi_throw",
        "guest-agent-hold-hold_1:confirm-rollback"
      );
    });

    it("voids an authorized PaymentIntent when deposit persistence throws", async () => {
      depositService.findGuestSavedPaymentMethod.mockResolvedValueOnce({
        customerId: "cus_1",
        paymentMethodId: "pm_1",
      });
      payments.chargeOffSession.mockResolvedValueOnce({
        id: "pi_persist_fail",
        status: "requires_capture",
      });
      depositService.create.mockRejectedValueOnce(new Error("write failed"));

      const res = await confirm("nonce_persist_fail");

      expect(res.statusCode).toBe(500);
      expect(payments.cancelPaymentIntent).toHaveBeenCalledWith(
        "pi_persist_fail",
        "guest-agent-hold-hold_1:confirm-rollback"
      );
    });

    it("refuses a deposit above maxDepositCents without any Stripe call", async () => {
      vi.mocked(holdService.getById).mockResolvedValue({
        ...paidHold,
        upgradeFeeCents: 10_001,
      } as never);

      const res = await confirm("nonce_over_cap");

      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("DEPOSIT_EXCEEDED");
      expect(depositService.findGuestSavedPaymentMethod).not.toHaveBeenCalled();
      expect(payments.chargeOffSession).not.toHaveBeenCalled();
    });
  });

  // #13792: the guest record is the contact an agent booking uses.
  describe("required contact at confirm", () => {
    const confirm = () =>
      post("/holds/confirm", {
        holdId: "hold_1",
        sessionId: "sess_1",
        confirmNonce: "nonce_contact",
      });
    const savedCard = { customerId: "cus_1", paymentMethodId: "pm_1" };

    beforeEach(() => {
      vi.mocked(venueService.getById).mockResolvedValue({
        settings: { requireEmail: true, requirePhone: true },
      } as never);
      vi.mocked(guestService.getById).mockResolvedValue({ ...baseGuest, phone: null } as never);
      vi.mocked(holdService.getById).mockResolvedValue(baseHold as never);
      vi.mocked(depositService.getByHoldId).mockResolvedValue(null);
    });

    afterEach(() => {
      vi.mocked(venueService.getById).mockReset();
      depositService.findGuestSavedPaymentMethod.mockReset();
    });

    const expectContactRefusal = (res: Awaited<ReturnType<typeof confirm>>) => {
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe("CONTACT_REQUIRED");
      expect(res.json().detail).toBe(
        "This venue requires a phone number to book. Ask the venue to add the missing contact details to your guest record, or book on the venue's booking page."
      );
      expect(guestTokens.releaseConfirmNonce).toHaveBeenCalledWith("venue_1", "audit_1", 400);
      expect(payments.chargeOffSession).not.toHaveBeenCalled();
      expect(confirmHold).not.toHaveBeenCalled();
    };

    it("refuses a booking without a deposit and releases the nonce", async () => {
      expectContactRefusal(await confirm());
    });

    it("refuses when a required email is missing and releases the nonce", async () => {
      vi.mocked(venueService.getById).mockResolvedValue({
        settings: { requireEmail: true },
      } as never);
      vi.mocked(guestService.getById).mockResolvedValue({ ...baseGuest, email: null } as never);

      const res = await confirm();
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe("CONTACT_REQUIRED");
      expect(res.json().detail).toBe(
        "This venue requires an email address to book. Ask the venue to add the missing contact details to your guest record, or book on the venue's booking page."
      );
      expect(guestTokens.releaseConfirmNonce).toHaveBeenCalledWith("venue_1", "audit_1", 400);
      expect(payments.chargeOffSession).not.toHaveBeenCalled();
      expect(confirmHold).not.toHaveBeenCalled();
    });

    it("refuses before charging a saved card", async () => {
      vi.mocked(holdService.getById).mockResolvedValue({
        ...baseHold,
        upgradeFeeCents: 5_000,
      } as never);
      depositService.findGuestSavedPaymentMethod.mockResolvedValue(savedCard);

      expectContactRefusal(await confirm());
    });

    it("still hands off to hosted checkout, which collects the contact, when no card is saved", async () => {
      vi.mocked(holdService.getById).mockResolvedValue({
        ...baseHold,
        upgradeFeeCents: 5_000,
      } as never);
      depositService.findGuestSavedPaymentMethod.mockResolvedValue(null);

      const res = await confirm();

      expect(res.statusCode).toBe(402);
      expect(res.json().code).toBe("DEPOSIT_CHECKOUT_REQUIRED");
    });

    it("confirms when the guest record has everything the venue requires", async () => {
      vi.mocked(guestService.getById).mockResolvedValue(baseGuest as never);
      vi.mocked(confirmHold).mockResolvedValueOnce({
        success: true,
        reservation: baseReservation,
      } as never);

      expect((await confirm()).statusCode).toBe(201);
    });

    it("charges the saved card and confirms when the guest record has all required contact", async () => {
      vi.mocked(holdService.getById).mockResolvedValue({
        ...baseHold,
        upgradeFeeCents: 5_000,
      } as never);
      vi.mocked(guestService.getById).mockResolvedValue(baseGuest as never);
      depositService.findGuestSavedPaymentMethod.mockResolvedValue(savedCard);
      payments.chargeOffSession.mockResolvedValueOnce({
        id: "pi_saved_contact_1",
        status: "requires_capture",
      });
      vi.mocked(depositService.create).mockResolvedValueOnce({ id: "dep_saved_1" } as never);
      vi.mocked(depositService.hold).mockResolvedValueOnce(undefined as never);
      vi.mocked(confirmHold).mockResolvedValueOnce({
        success: true,
        reservation: baseReservation,
      } as never);

      const res = await confirm();

      expect(res.statusCode).toBe(201);
      expect(payments.chargeOffSession).toHaveBeenCalledTimes(1);
      expect(depositService.create).toHaveBeenLastCalledWith(
        expect.objectContaining({ upgradeFeeCents: 5_000 })
      );
    });

    it("refuses when a deposit is already on the hold and required contact is missing", async () => {
      vi.mocked(holdService.getById).mockResolvedValue({
        ...baseHold,
        upgradeFeeCents: 5_000,
      } as never);
      vi.mocked(depositService.getByHoldId).mockResolvedValue({
        id: "dep_existing",
        status: "held",
      } as never);
      vi.mocked(guestService.getById).mockResolvedValue({ ...baseGuest, phone: null } as never);

      expectContactRefusal(await confirm());
    });
  });

  it("caps a guest's active holds and frees a slot when one is confirmed", async () => {
    vi.mocked(holdService.create).mockResolvedValue({ success: true, hold: baseHold } as never);
    const payload = { date: "2099-12-30", time: "2099-12-30T19:00:00.000Z", partySize: 2 };

    for (let i = 0; i < MAX_ACTIVE_HOLDS; i++) {
      expect((await post("/holds", payload)).statusCode).toBe(201);
    }
    const over = await post("/holds", payload);
    expect(over.statusCode).toBe(429);
    expect(over.json().code).toBe("TOO_MANY_HOLDS");
    expect(holdService.create).toHaveBeenCalledTimes(MAX_ACTIVE_HOLDS);
    expect(guestTokens.recordAudit).toHaveBeenLastCalledWith(
      expect.objectContaining({ tool: "preview_and_hold", statusCode: 429 })
    );

    vi.mocked(holdService.getById).mockResolvedValueOnce(baseHold as never);
    vi.mocked(confirmHold).mockResolvedValueOnce({
      success: true,
      reservation: baseReservation,
    } as never);
    await post("/holds/confirm", { holdId: "hold_1", sessionId: "sess_1", confirmNonce: "n_free" });
    expect((await post("/holds", payload)).statusCode).toBe(201);
  });

  it("does not count a refused hold against the cap", async () => {
    vi.mocked(holdService.create).mockResolvedValue({
      success: false,
      refusal: { kind: "unavailable" },
    } as never);
    const payload = { date: "2099-12-30", time: "2099-12-30T19:00:00.000Z", partySize: 2 };

    for (let i = 0; i <= MAX_ACTIVE_HOLDS; i++) {
      expect((await post("/holds", payload)).statusCode).toBe(409);
    }
  });

  it("does not count a hold whose creation threw against the cap", async () => {
    const payload = { date: "2099-12-30", time: "2099-12-30T19:00:00.000Z", partySize: 2 };
    vi.mocked(holdService.create).mockRejectedValue(new Error("db down"));
    for (let i = 0; i < MAX_ACTIVE_HOLDS; i++) {
      expect((await post("/holds", payload)).statusCode).toBe(500);
    }

    vi.mocked(holdService.create).mockResolvedValue({ success: true, hold: baseHold } as never);
    expect((await post("/holds", payload)).statusCode).toBe(201);
  });

  it("rate limits each guest token separately, not the agent service's IP", async () => {
    const other = { ...authHeaders, authorization: `Bearer ${RAW_TOKEN}other` };
    const payload = { tool: "confirm_booking", statusCode: 400 };

    const first = await post("/audit", payload);
    await post("/audit", payload);
    const second = await post("/audit", payload, other);

    expect(Number(second.headers["x-ratelimit-remaining"])).toBeGreaterThan(
      Number(first.headers["x-ratelimit-remaining"]) - 2
    );
    expect(second.headers["x-ratelimit-remaining"]).toBe("119");
  });
});
