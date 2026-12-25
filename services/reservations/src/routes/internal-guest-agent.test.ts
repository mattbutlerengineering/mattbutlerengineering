import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import type { GuestAgentToken } from "@mbe/types";
import { buildApp } from "../app.js";
import { DuplicateGuestAgentConfirmNonceError } from "../services/guest-agent-token.js";
import type { NotificationDispatcher } from "../notifications/index.js";
import type { JobsPort } from "../transitions/ports.js";

vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn(),
}));

vi.mock("../services/reservation.js", () => ({
  reservationService: {
    getById: vi.fn(),
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    cancel: vi.fn(),
  },
}));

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

vi.mock("../services/reservation-modification.js", async () => {
  const actual = await vi.importActual("../services/reservation-modification.js");
  return { ...actual, modifyReservation: vi.fn() };
});

import { resolveVenueId } from "../services/resolve-venue.js";
import { reservationService } from "../services/reservation.js";
import { venueService } from "../services/venue.js";
import { guestService } from "../services/guest.js";
import { holdService } from "../services/hold.js";
import { rebookRequiresDeposit } from "../services/manage-rebook-deps.js";
import { confirmHold } from "../services/confirm-hold.js";
import { cancelReservationWithDeposit } from "../services/reservation-cancellation.js";
import { modifyReservation } from "../services/reservation-modification.js";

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
  date: "2026-12-30",
  startTime: "2026-12-30T19:00:00.000Z",
  endTime: "2026-12-30T21:00:00.000Z",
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
  date: "2026-12-30",
  startTime: "2026-12-30T19:00:00.000Z",
  endTime: "2026-12-30T21:00:00.000Z",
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
  };
  const slotAlertService = {
    createAlert: vi.fn(),
  };
  const depositService = {
    getByReservationId: vi.fn(),
    getById: vi.fn(),
    getByHoldId: vi.fn(),
    refund: vi.fn(),
  };

  beforeAll(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.INTERNAL_SERVICE_TOKEN = INTERNAL_SECRET;
    app = await buildApp({
      logger: false,
      notificationPort: stubNotifications(),
      jobs: stubJobs(),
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
    process.env.INTERNAL_SERVICE_TOKEN = INTERNAL_SECRET;
    vi.mocked(resolveVenueId).mockResolvedValue("venue_1");
    guestTokens.verify.mockResolvedValue({ ok: true, token: baseToken });
    guestTokens.recordAudit.mockResolvedValue("audit_1");
    guestTokens.recordAuditStatus.mockResolvedValue(undefined);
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
  });

  afterAll(async () => {
    await app.close();
  });

  it("lists only reservations matching the token's { venueId, guestId }", async () => {
    vi.mocked(reservationService.list).mockResolvedValueOnce({
      data: [
        baseReservation,
        { ...baseReservation, id: "res_other_guest", guestId: "guest_2" },
        { ...baseReservation, id: "res_other_venue", venueId: "venue_2" },
      ],
      pagination: { page: 1, limit: 50, total: 3, totalPages: 1 },
    } as never);

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/internal/guest-agent/reservations?scope=all&limit=10",
      headers: authHeaders,
    });

    expect(res.statusCode).toBe(200);
    expect(reservationService.list).toHaveBeenCalledWith({
      venueId: "venue_1",
      guestId: "guest_1",
      page: 1,
      limit: 50,
    });
    const body = res.json() as { data: Array<{ id: string }> };
    expect(body.data.map((r) => r.id)).toEqual(["res_1"]);
  });

  it("creates a hold, rejects tableId/combinationId/sectionId/experienceId via holdService, and enforces maxPartySize and maxDepositCents", async () => {
    const overParty = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/holds",
      headers: authHeaders,
      payload: { date: "2026-12-30", time: "2026-12-30T19:00:00.000Z", partySize: 6 },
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
      payload: { date: "2026-12-30", time: "2026-12-30T19:00:00.000Z", partySize: 2 },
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
        date: "2026-12-30",
        time: "2026-12-30T19:00:00.000Z",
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

  it("previews cancellation fee, enforces allowCancel, and executes cancel/modify with holdId and sessionId", async () => {
    vi.mocked(reservationService.getById).mockResolvedValue(baseReservation as never);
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
        date: "2026-12-30",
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
        date: "2026-12-30",
        windowStartMin: 1140,
        windowEndMin: 1260,
        partySize: 2,
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data.id).toBe("alert_1");
    expect(guestTokens.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ tool: "join_slot_alert", statusCode: 201 })
    );

    const audit = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/audit",
      headers: authHeaders,
      payload: { tool: "confirm_booking", statusCode: 400 },
    });
    expect(audit.statusCode).toBe(204);
  });
});
