import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { ClaimSlotAlertResponseSchema, SlotAlertResponseSchema } from "@mbe/types";
import { buildApp } from "../app.js";
import type { DomainServices } from "../services/domain-services.js";

const slotAlertService = {
  createAlert: vi.fn(),
  backfillSlot: vi.fn(),
  backfillCancelledReservation: vi.fn(),
  claimByToken: vi.fn(),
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
    it("creates a slot alert and returns 201 with no guest PII", async () => {
      vi.mocked(slotAlertService.createAlert).mockResolvedValueOnce({
        ok: true,
        alert: mockAlert,
        deduplicated: false,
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
        },
      });

      expect(res.statusCode).toBe(201);
      const body = res.json() as { data: unknown };
      expect(SlotAlertResponseSchema.safeParse(body.data).success).toBe(true);
      expect(JSON.stringify(body)).not.toContain("alex@example.com");
      expect(JSON.stringify(body)).not.toContain("5551234567");
    });

    it("returns 200 when an identical WAITING alert already exists (idempotent)", async () => {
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
        },
      });

      expect(res.statusCode).toBe(200);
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
        },
      });

      expect(res.statusCode).toBe(404);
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
