import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import type { DomainServices } from "../services/domain-services.js";
import { buildApp } from "../app.js";

const recoveryCaseService = {
  list: vi.fn(),
  listGuestNotes: vi.fn(),
  getById: vi.fn(),
  createManual: vi.fn(),
  update: vi.fn(),
} as unknown as DomainServices["recoveryCaseService"];

const list = vi.mocked(recoveryCaseService.list);
const listGuestNotes = vi.mocked(recoveryCaseService.listGuestNotes);
const getById = vi.mocked(recoveryCaseService.getById);
const createManual = vi.mocked(recoveryCaseService.createManual);
const update = vi.mocked(recoveryCaseService.update);

const venueMembershipLookup = vi.fn();

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("jose", () => ({
  jwtVerify: vi.fn(),
  createRemoteJWKSet: vi.fn(() => vi.fn()),
}));

import { jwtVerify } from "jose";

const AUTH = { authorization: "Bearer staff-token" };

const SAMPLE_CASE = {
  id: "rc_1",
  venueId: "venue-a",
  status: "OPEN" as const,
  source: "MANUAL" as const,
  reservationId: null,
  feedbackId: null,
  summary: "Guest waited 30 minutes",
  evidenceSnapshot: {
    version: 1 as const,
    assembledAt: "2026-12-25T04:00:00.000Z",
    venueId: "venue-a",
    reservation: null,
    timing: null,
    reservationEvents: [],
    tableEvents: [],
    waitlistEntries: [],
    deposit: null,
    feedback: null,
  },
  resolutionNote: null,
  resolvedBySub: null,
  resolvedAt: null,
  createdAt: "2026-12-25T04:00:00.000Z",
  updatedAt: "2026-12-25T04:00:00.000Z",
};

describe("/api/v1/recovery-cases", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({
      logger: false,
      services: { recoveryCaseService },
      venueMembershipLookup,
    });
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    venueMembershipLookup.mockImplementation(
      async (_userId: string, venueId: string) => venueId === "venue-a"
    );
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: {
        sub: "staff-1",
        iss: "https://test.auth0.com/",
        aud: "https://api.example.com",
        permissions: [],
      },
      protectedHeader: { alg: "RS256" },
    } as never);
  });

  afterAll(async () => {
    await app.close();
  });

  it("rejects unauthenticated requests with 401", async () => {
    expect(
      (await app.inject({ method: "GET", url: "/api/v1/recovery-cases?venueId=venue-a" }))
        .statusCode
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/recovery-cases?venueId=venue-a",
          payload: { summary: "x" },
        })
      ).statusCode
    ).toBe(401);
    expect(list).not.toHaveBeenCalled();
    expect(createManual).not.toHaveBeenCalled();
  });

  it("GET guest-notes lists what happy guests wrote, for venue members only (#15045)", async () => {
    const note = {
      id: "fb_1",
      rating: 5,
      tags: ["service"],
      comment: "Maria was wonderful.",
      submittedAt: "2026-12-29T15:00:00.000Z",
      reservation: {
        id: "res_1",
        guestName: "Ana Diaz",
        date: "2026-12-28",
        startTime: "2026-12-29T00:30:00.000Z",
      },
    };
    listGuestNotes.mockResolvedValue([note]);
    const get = (venueId: string, headers = {}) =>
      app.inject({
        method: "GET",
        url: `/api/v1/recovery-cases/guest-notes?venueId=${venueId}`,
        headers,
      });

    expect((await get("venue-a")).statusCode).toBe(401);
    expect((await get("venue-b", AUTH)).statusCode).toBe(403);
    expect(listGuestNotes).not.toHaveBeenCalled();

    const res = await get("venue-a", AUTH);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: [note] });
    expect(listGuestNotes).toHaveBeenCalledWith("venue-a");
    expect(getById).not.toHaveBeenCalled();
  });

  it("GET lists cases for an authorized venue member and filters by status", async () => {
    list.mockResolvedValue([SAMPLE_CASE]);
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/recovery-cases?venueId=venue-a&status=OPEN",
      headers: AUTH,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: [SAMPLE_CASE] });
    expect(list).toHaveBeenCalledWith("venue-a", { status: "OPEN" });
  });

  it("GET denies access (403) when caller lacks membership for venueId", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/recovery-cases?venueId=venue-b",
      headers: AUTH,
    });
    expect(res.statusCode).toBe(403);
    expect(list).not.toHaveBeenCalled();
  });

  it("GET /:id returns case or 404 when missing/other venue", async () => {
    getById.mockResolvedValueOnce(SAMPLE_CASE).mockResolvedValueOnce(null);

    const ok = await app.inject({
      method: "GET",
      url: "/api/v1/recovery-cases/rc_1?venueId=venue-a",
      headers: AUTH,
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ data: SAMPLE_CASE });

    const missing = await app.inject({
      method: "GET",
      url: "/api/v1/recovery-cases/rc_other?venueId=venue-a",
      headers: AUTH,
    });
    expect(missing.statusCode).toBe(404);
  });

  it("POST creates a manual case (201) and maps cross-venue reservationId to 404", async () => {
    createManual
      .mockResolvedValueOnce({ ok: true, data: SAMPLE_CASE })
      .mockResolvedValueOnce({ ok: false, reason: "reservation_not_found" });

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/recovery-cases?venueId=venue-a",
      headers: AUTH,
      payload: { summary: "Guest waited 30 minutes" },
    });
    expect(created.statusCode).toBe(201);
    expect(createManual).toHaveBeenCalledWith("venue-a", {
      summary: "Guest waited 30 minutes",
    });

    const badRes = await app.inject({
      method: "POST",
      url: "/api/v1/recovery-cases?venueId=venue-a",
      headers: AUTH,
      payload: { summary: "Complaint", reservationId: "res-venue-b" },
    });
    expect(badRes.statusCode).toBe(404);
  });

  it("POST rejects blank summary with 400", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/recovery-cases?venueId=venue-a",
      headers: AUTH,
      payload: { summary: "   " },
    });
    expect(res.statusCode).toBe(400);
    expect(createManual).not.toHaveBeenCalled();
  });

  it("PATCH updates status (200), returns 404 on missing, and 409 on already-resolved", async () => {
    const resolved = { ...SAMPLE_CASE, status: "RESOLVED" as const, resolvedBySub: "staff-1" };
    update
      .mockResolvedValueOnce({ ok: true, data: resolved })
      .mockResolvedValueOnce({ ok: false, reason: "not_found" })
      .mockResolvedValueOnce({ ok: false, reason: "already_closed" });

    const ok = await app.inject({
      method: "PATCH",
      url: "/api/v1/recovery-cases/rc_1?venueId=venue-a",
      headers: AUTH,
      payload: { status: "RESOLVED", resolutionNote: "Sent apology" },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ data: resolved });
    expect(update).toHaveBeenCalledWith(
      "venue-a",
      "rc_1",
      { status: "RESOLVED", resolutionNote: "Sent apology" },
      "staff-1"
    );

    const missing = await app.inject({
      method: "PATCH",
      url: "/api/v1/recovery-cases/missing?venueId=venue-a",
      headers: AUTH,
      payload: { status: "DISMISSED" },
    });
    expect(missing.statusCode).toBe(404);

    const conflict = await app.inject({
      method: "PATCH",
      url: "/api/v1/recovery-cases/rc_1?venueId=venue-a",
      headers: AUTH,
      payload: { status: "DISMISSED" },
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().code).toBe("recovery-case-closed");
  });
});
