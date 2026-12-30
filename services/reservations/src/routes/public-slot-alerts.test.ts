import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import {
  ClaimSlotAlertResponseSchema,
  SlotAlertResponseSchema,
  SlotAlertStatusViewSchema,
} from "@mbe/types";
import { buildApp } from "../app.js";
import type { DomainServices } from "../services/domain-services.js";
import { NotificationDispatcher } from "../notifications/notification-dispatcher.js";
import { generateSlotAlertManageToken } from "../services/waitlist-status-token.js";

const slotAlertService = {
  createAlert: vi.fn(),
  backfillSlot: vi.fn(),
  backfillCancelledReservation: vi.fn(),
  claimByToken: vi.fn(),
  getStatusByManageToken: vi.fn(),
  declineByManageToken: vi.fn(),
  cancelByManageToken: vi.fn(),
  handleAlertExpiry: vi.fn(),
  markClaimedByHoldId: vi.fn(),
  expireAndCascade: vi.fn(),
} as unknown as DomainServices["slotAlertService"];

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue-1"),
}));

import { resolveVenueId } from "../services/resolve-venue.js";

const mockAlert = {
  id: "alert-1",
  venueId: "venue-1",
  date: "2026-07-18",
  windowStartMin: 1080,
  windowEndMin: 1200,
  partySize: 4,
  guestName: "Alex Rivera",
  guestPhone: "+15551234567",
  guestEmail: "alex@example.com",
  status: "WAITING" as const,
  claimToken: null,
  holdId: null,
  offeredStartTime: null,
  offeredTableId: null,
  notifiedAt: null,
  expiresAt: null,
  createdAt: new Date("2026-07-10T12:00:00.000Z"),
  updatedAt: new Date("2026-07-10T12:00:00.000Z"),
};

const mockHold = {
  id: "hold-1",
  venueId: "venue-1",
  tableId: "table-1",
  date: "2026-07-18",
  startTime: "2026-07-18T19:00:00.000Z",
  endTime: "2026-07-18T21:00:00.000Z",
  partySize: 4,
  sessionId: "sess-123",
  expiresAt: "2026-07-10T12:15:00.000Z",
  createdAt: "2026-07-10T12:00:00.000Z",
};

async function appWith(smsEnabled: boolean): Promise<FastifyInstance> {
  const email = { emailEnabled: true } as never;
  const sms = smsEnabled ? ({} as never) : null;
  const built = await buildApp({
    logger: false,
    services: { slotAlertService },
    notificationPort: new NotificationDispatcher({ emailAdapter: email, smsAdapter: sms }),
  });
  await built.ready();
  return built;
}

describe("Public slot-alert routes (#12877)", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({ logger: false, services: { slotAlertService } });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
  });

  describe("POST /public/v1/venues/:slug/slot-alerts", () => {
    const CONSENT_AT = "2026-07-10T12:00:00.000Z";

    it("creates a slot alert and returns 201 with manageToken and no guest PII", async () => {
      vi.mocked(slotAlertService.createAlert).mockResolvedValueOnce({
        ok: true,
        alert: mockAlert,
        deduplicated: false,
        manageToken: "tok-manage-1",
      });

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/slot-alerts",
        payload: {
          date: "2026-07-18",
          windowStartMin: 1080,
          windowEndMin: 1200,
          partySize: 4,
          guestName: "Alex Rivera",
          guestEmail: "alex@example.com",
          notificationConsentAt: CONSENT_AT,
          locale: "fr-CA",
        },
      });

      expect(res.statusCode).toBe(201);
      expect(slotAlertService.createAlert).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ locale: "fr-CA" })
      );
      const body = res.json() as { data: { manageToken?: string } };
      expect(SlotAlertResponseSchema.safeParse(body.data).success).toBe(true);
      expect(body.data.manageToken).toBe("tok-manage-1");
      expect(JSON.stringify(body)).not.toContain("alex@example.com");
      expect(JSON.stringify(body)).not.toContain("5551234567");
    });

    it("returns 200 without manageToken when an identical WAITING alert already exists (idempotent)", async () => {
      vi.mocked(slotAlertService.createAlert).mockResolvedValueOnce({
        ok: true,
        alert: mockAlert,
        deduplicated: true,
      });

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/slot-alerts",
        payload: {
          date: "2026-07-18",
          windowStartMin: 1080,
          windowEndMin: 1200,
          partySize: 4,
          guestName: "Alex Rivera",
          guestEmail: "alex@example.com",
          notificationConsentAt: CONSENT_AT,
        },
      });

      expect(res.statusCode).toBe(200);
      expect((res.json() as { data: { manageToken?: string } }).data.manageToken).toBeUndefined();
    });

    it("returns 400 RFC-7807 Problem Details when notificationConsentAt is missing (#13626)", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/slot-alerts",
        payload: {
          date: "2026-07-18",
          windowStartMin: 1080,
          windowEndMin: 1200,
          partySize: 4,
          guestName: "Alex Rivera",
          guestEmail: "alex@example.com",
        },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ status: 400 });
      expect(slotAlertService.createAlert).not.toHaveBeenCalled();
    });

    it("returns 400 RFC-7807 Problem Details for a past date", async () => {
      vi.mocked(slotAlertService.createAlert).mockResolvedValueOnce({
        ok: false,
        reason: "past_date",
      });

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/slot-alerts",
        payload: {
          date: "2020-01-01",
          windowStartMin: 1080,
          windowEndMin: 1200,
          partySize: 4,
          guestName: "Alex Rivera",
          guestEmail: "alex@example.com",
          notificationConsentAt: CONSENT_AT,
        },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ status: 400, title: "Invalid Date" });
    });

    it("returns 400 when neither email nor phone is provided or window is inverted", async () => {
      const noContact = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/slot-alerts",
        payload: {
          date: "2026-07-18",
          windowStartMin: 1080,
          windowEndMin: 1200,
          partySize: 4,
          guestName: "Alex Rivera",
          notificationConsentAt: CONSENT_AT,
        },
      });
      expect(noContact.statusCode).toBe(400);

      const invertedWindow = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/slot-alerts",
        payload: {
          date: "2026-07-18",
          windowStartMin: 1200,
          windowEndMin: 1080,
          partySize: 4,
          guestName: "Alex Rivera",
          guestEmail: "alex@example.com",
          notificationConsentAt: CONSENT_AT,
        },
      });
      expect(invertedWindow.statusCode).toBe(400);
    });

    it("returns 404 when venue slug does not exist", async () => {
      vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/missing-venue/slot-alerts",
        payload: {
          date: "2026-07-18",
          windowStartMin: 1080,
          windowEndMin: 1200,
          partySize: 4,
          guestName: "Alex Rivera",
          guestEmail: "alex@example.com",
          notificationConsentAt: CONSENT_AT,
        },
      });

      expect(res.statusCode).toBe(404);
    });
  });

  describe("Signed-token lifecycle routes: status, decline, cancel (#13626)", () => {
    it("reads non-PII status with Cache-Control: no-store and rejects cross-venue/tampered tokens with 403", async () => {
      const token = generateSlotAlertManageToken("alert-1", "venue-1");
      vi.mocked(slotAlertService.getStatusByManageToken).mockResolvedValueOnce(mockAlert);

      const ok = await app.inject({
        method: "GET",
        url: `/public/v1/venues/the-oak-table/slot-alerts/status?token=${encodeURIComponent(token)}`,
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.headers["cache-control"]).toBe("no-store");
      expect(
        SlotAlertStatusViewSchema.safeParse((ok.json() as { data: unknown }).data).success
      ).toBe(true);
      expect(ok.body).not.toContain("alex@example.com");
      expect(ok.body).not.toContain("5551234567");

      const wrongVenueToken = generateSlotAlertManageToken("alert-1", "venue-other");
      const crossVenue = await app.inject({
        method: "GET",
        url: `/public/v1/venues/the-oak-table/slot-alerts/status?token=${encodeURIComponent(wrongVenueToken)}`,
      });
      expect(crossVenue.statusCode).toBe(403);

      const tampered = await app.inject({
        method: "GET",
        url: `/public/v1/venues/the-oak-table/slot-alerts/status?token=${encodeURIComponent(`${token}x`)}`,
      });
      expect(tampered.statusCode).toBe(403);
    });

    it("names the offered time while the offer is open, and not after (#15178)", async () => {
      const token = generateSlotAlertManageToken("alert-1", "venue-1");
      const offeredStartTime = new Date("2026-07-18T19:00:00.000Z");
      const read = async (status: "NOTIFIED" | "EXPIRED") => {
        vi.mocked(slotAlertService.getStatusByManageToken).mockResolvedValueOnce({
          ...mockAlert,
          status,
          offeredStartTime,
        });
        const res = await app.inject({
          method: "GET",
          url: `/public/v1/venues/the-oak-table/slot-alerts/status?token=${encodeURIComponent(token)}`,
        });
        return (res.json() as { data: { offeredStartTime?: string | null } }).data.offeredStartTime;
      };
      expect(await read("NOTIFIED")).toBe("2026-07-18T19:00:00.000Z");
      expect(await read("EXPIRED")).toBeNull();
    });

    it("declines an offered alert via POST /decline and returns 409 on invalid state", async () => {
      const token = generateSlotAlertManageToken("alert-1", "venue-1");
      const declinedAt = new Date("2026-07-10T13:00:00.000Z");
      vi.mocked(slotAlertService.declineByManageToken).mockResolvedValueOnce({
        ok: true,
        alert: { ...mockAlert, status: "CANCELLED", declinedAt },
        cascaded: true,
      });

      const ok = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/slot-alerts/decline",
        payload: { token },
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.headers["cache-control"]).toBe("no-store");
      expect((ok.json() as { data: { status: string; declinedAt: string } }).data).toMatchObject({
        status: "CANCELLED",
        declinedAt: declinedAt.toISOString(),
      });

      vi.mocked(slotAlertService.declineByManageToken).mockResolvedValueOnce({
        ok: false,
        reason: "invalid_state",
      });
      const conflict = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/slot-alerts/decline",
        payload: { token },
      });
      expect(conflict.statusCode).toBe(409);

      const crossVenue = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/slot-alerts/decline",
        payload: { token: generateSlotAlertManageToken("alert-1", "venue-other") },
      });
      expect(crossVenue.statusCode).toBe(403);
    });

    it("cancels an alert via DELETE /cancel and rejects missing/tampered tokens with 403", async () => {
      const token = generateSlotAlertManageToken("alert-1", "venue-1");
      vi.mocked(slotAlertService.cancelByManageToken).mockResolvedValueOnce({
        ok: true,
        alert: { ...mockAlert, status: "CANCELLED" },
        cascaded: false,
      });

      const ok = await app.inject({
        method: "DELETE",
        url: `/public/v1/venues/the-oak-table/slot-alerts/cancel?token=${encodeURIComponent(token)}`,
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.headers["cache-control"]).toBe("no-store");
      expect((ok.json() as { data: { status: string } }).data.status).toBe("CANCELLED");

      const missing = await app.inject({
        method: "DELETE",
        url: "/public/v1/venues/the-oak-table/slot-alerts/cancel",
      });
      expect(missing.statusCode).toBe(403);
    });
  });

  describe("POST /public/v1/venues/:slug/slot-alerts/claim", () => {
    it("returns 200 with Cache-Control: no-store, pre-held slot details, and zero guest PII", async () => {
      vi.mocked(slotAlertService.claimByToken).mockResolvedValueOnce({
        ok: true,
        alert: {
          ...mockAlert,
          status: "NOTIFIED",
          claimToken: "valid-token",
          holdId: mockHold.id,
          expiresAt: new Date(mockHold.expiresAt),
        },
        hold: mockHold,
      });

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/slot-alerts/claim",
        payload: { claimToken: "valid-token" },
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers["cache-control"]).toBe("no-store");
      const body = res.json() as { data: unknown };
      expect(ClaimSlotAlertResponseSchema.safeParse(body.data).success).toBe(true);
      expect(JSON.stringify(body)).not.toContain("alex@example.com");
      expect(JSON.stringify(body)).not.toContain("5551234567");
      expect(JSON.stringify(body)).not.toContain("Alex Rivera");
    });

    it("returns 410 with Cache-Control: no-store when the claim link has expired", async () => {
      vi.mocked(slotAlertService.claimByToken).mockResolvedValueOnce({
        ok: false,
        reason: "expired",
      });

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/slot-alerts/claim",
        payload: { claimToken: "expired-token" },
      });

      expect(res.statusCode).toBe(410);
      expect(res.headers["cache-control"]).toBe("no-store");
    });

    it("returns 409 when the alert was already claimed", async () => {
      vi.mocked(slotAlertService.claimByToken).mockResolvedValueOnce({
        ok: false,
        reason: "already_claimed",
      });

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/slot-alerts/claim",
        payload: { claimToken: "claimed-token" },
      });

      expect(res.statusCode).toBe(409);
    });

    it("returns 409 when availability revalidation fails during claim (#13626)", async () => {
      vi.mocked(slotAlertService.claimByToken).mockResolvedValueOnce({
        ok: false,
        reason: "unavailable",
      });

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/slot-alerts/claim",
        payload: { claimToken: "closed-slot-token" },
      });

      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ status: 409, title: "Slot Unavailable" });
    });

    it("returns 404 when the claim token is unknown", async () => {
      vi.mocked(slotAlertService.claimByToken).mockResolvedValueOnce({
        ok: false,
        reason: "not_found",
      });

      const res = await app.inject({
        method: "POST",
        url: "/public/v1/venues/the-oak-table/slot-alerts/claim",
        payload: { claimToken: "unknown-token" },
      });

      expect(res.statusCode).toBe(404);
    });
  });
});

// #14089: production cannot text, so a phone-only alert would take a hold and never reach the guest.
describe("Public slot-alert contact rule by SMS availability (#14089)", () => {
  const CONSENT_AT = "2026-07-10T12:00:00.000Z";
  const phoneOnly = {
    date: "2026-07-18",
    windowStartMin: 1080,
    windowEndMin: 1200,
    partySize: 4,
    guestName: "Alex Rivera",
    guestPhone: "+15551234567",
    notificationConsentAt: CONSENT_AT,
  };

  let smsOffApp: FastifyInstance;
  let smsOnApp: FastifyInstance;

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    smsOffApp = await appWith(false);
    smsOnApp = await appWith(true);
  });

  afterAll(async () => {
    await smsOffApp.close();
    await smsOnApp.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
  });

  it("rejects a phone-only alert with 400 when SMS is off", async () => {
    const res = await smsOffApp.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/slot-alerts",
      payload: phoneOnly,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().detail).toMatch(/email/i);
    expect(slotAlertService.createAlert).not.toHaveBeenCalled();
  });

  it("still accepts a phone-only alert when SMS is on", async () => {
    vi.mocked(slotAlertService.createAlert).mockResolvedValueOnce({
      ok: true,
      alert: mockAlert,
      deduplicated: false,
      manageToken: "tok",
    });
    const res = await smsOnApp.inject({
      method: "POST",
      url: "/public/v1/venues/the-oak-table/slot-alerts",
      payload: phoneOnly,
    });
    expect(res.statusCode).toBe(201);
  });
});
