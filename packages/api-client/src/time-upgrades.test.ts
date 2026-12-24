import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClient } from "./client.js";
import { TimeUpgradesClient } from "./time-upgrades.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

function makeClient(responseBody: unknown) {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(responseBody), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  );
  vi.stubGlobal("fetch", fetchMock);
  const api = new ApiClient({
    baseUrl: "http://localhost:3004",
    getAccessToken: () => "tok",
    maxRetries: 0,
  });
  return { client: new TimeUpgradesClient(api), fetchMock };
}

describe("TimeUpgradesClient (#13124)", () => {
  it("calls GET /api/v1/venues/:id/time-upgrades/settings", async () => {
    const settings = {
      venueId: "v-1",
      timeUpgradeMode: "ACTIVE",
      canManage: true,
      canPause: true,
      activeAuthorizations: 2,
      pendingNotifications: 1,
      failedNotifications: 0,
      updatedAt: "2026-07-10T18:00:00.000Z",
    };
    const { client, fetchMock } = makeClient({ data: settings });

    const res = await client.getSettings("v-1");

    expect(res).toEqual(settings);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/api/v1/venues/v-1/time-upgrades/settings");
    expect((init as RequestInit).method).toBe("GET");
  });

  it("calls PATCH /api/v1/venues/:id/time-upgrades/mode", async () => {
    const settings = {
      venueId: "v-1",
      timeUpgradeMode: "DISABLED",
      canManage: true,
      canPause: true,
      activeAuthorizations: 2,
      pendingNotifications: 1,
      failedNotifications: 0,
      updatedAt: "2026-07-10T18:05:00.000Z",
    };
    const { client, fetchMock } = makeClient({ data: settings });

    const res = await client.setMode("v-1", "DISABLED");

    expect(res.timeUpgradeMode).toBe("DISABLED");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/api/v1/venues/v-1/time-upgrades/mode");
    expect((init as RequestInit).method).toBe("PATCH");
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      timeUpgradeMode: "DISABLED",
    });
  });

  it("calls GET /api/v1/venues/:id/time-upgrades/changes with filters", async () => {
    const { client, fetchMock } = makeClient({ data: [] });

    await client.listChanges("v-1", { date: "2026-07-10", status: "CONSUMED" });

    const parsed = new URL(fetchMock.mock.calls[0]![0] as string);
    expect(parsed.pathname).toBe("/api/v1/venues/v-1/time-upgrades/changes");
    expect(parsed.searchParams.get("date")).toBe("2026-07-10");
    expect(parsed.searchParams.get("status")).toBe("CONSUMED");
  });

  it("calls GET /api/v1/venues/:id/time-upgrades/report with date window", async () => {
    const report = {
      venueId: "v-1",
      from: "2026-07-01",
      to: "2026-07-10",
      timeUpgradeMode: "OBSERVATION",
      preferredTimeMatches: {
        moved: 0,
        observedMatch: 3,
        observedNoMatch: 1,
        noMatch: 0,
        stale: 0,
        skippedRecursion: 0,
      },
      directFills: 4,
      subsequentReservations: 0,
      futureRequestOffers: 0,
      futureRequestClaims: 0,
      futureRequestCompletedCovers: 0,
      completedCovers: { total: 10, upgraded: 0, direct: 10, subsequent: 0 },
      authorizations: { active: 2, consumed: 0, withdrawn: 1, expired: 0 },
      notifications: { pending: 0, processing: 0, sent: 0, failed: 0, cancelled: 0 },
      byServiceDate: [],
    };
    const { client, fetchMock } = makeClient({ data: report });

    const res = await client.getReport("v-1", { from: "2026-07-01", to: "2026-07-10" });

    expect(res).toEqual(report);
    const parsed = new URL(fetchMock.mock.calls[0]![0] as string);
    expect(parsed.pathname).toBe("/api/v1/venues/v-1/time-upgrades/report");
    expect(parsed.searchParams.get("from")).toBe("2026-07-01");
    expect(parsed.searchParams.get("to")).toBe("2026-07-10");
  });

  it("calls GET /api/v1/reservations/:id/events for reservation history", async () => {
    const { client, fetchMock } = makeClient({ data: [], nextCursor: null });

    await client.listReservationEvents("res-1", { limit: 20 });

    const parsed = new URL(fetchMock.mock.calls[0]![0] as string);
    expect(parsed.pathname).toBe("/api/v1/reservations/res-1/events");
    expect(parsed.searchParams.get("limit")).toBe("20");
  });
});
