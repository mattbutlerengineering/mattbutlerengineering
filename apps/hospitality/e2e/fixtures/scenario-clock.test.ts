import { afterEach, describe, expect, it, vi } from "vitest";
import type { Page } from "@playwright/test";
import { withTimeZone } from "../../src/test/with-time-zone.js";
import {
  VISUAL_FIXED_NOW,
  VISUAL_TIME_ZONE,
  atScenarioTime,
  onScenarioDay,
  scenarioDay,
} from "../helpers/scenario-clock.js";
import { mockApi, mockNightOfManage, mockPublicInvite, mockPublicProposal } from "../api-mocks.js";

// Run under a non-UTC Node zone so any accidental reliance on the ambient zone or clock fails.
withTimeZone("America/Los_Angeles");

// Two simulated runner dates spanning a weekday AND week boundary (Sunday -> Tuesday).
const RUNNER_SUNDAY = new Date("2026-10-18T23:55:00Z");
const RUNNER_TUESDAY = new Date("2026-10-20T09:15:00Z");

const FIXTURE_ROWS = [
  {
    id: "res_1",
    date: "2026-05-17",
    startTime: "2026-05-17T18:00:00.000Z",
    endTime: "2026-05-17T19:30:00.000Z",
  },
];

interface RecordedRequest {
  method: string;
  url: string;
  body?: unknown;
}

function createStandinPage() {
  const handlers: Array<{
    pattern: string | RegExp;
    handler: (route: unknown) => unknown;
  }> = [];
  const page = {
    route: async (pattern: string | RegExp, handler: (route: unknown) => unknown) => {
      handlers.push({ pattern, handler });
    },
    addInitScript: async () => {},
    evaluate: async () => {},
  } as unknown as Page;

  async function request(req: RecordedRequest): Promise<{ status: number; body: string } | null> {
    for (let i = handlers.length - 1; i >= 0; i -= 1) {
      const entry = handlers[i];
      if (!entry) continue;
      const hit =
        typeof entry.pattern === "string"
          ? new RegExp(
              `^${entry.pattern
                .replace(/[.+^${}()|[\]\\?]/g, "\\$&")
                .replace(/\*\*/g, "@@")
                .replace(/\*/g, "[^/]*")
                .replace(/@@/g, ".*")}$`
            ).test(req.url)
          : entry.pattern.test(req.url);
      if (!hit) continue;
      let result: { status: number; body: string } | null = null;
      let fellBack = false;
      await entry.handler({
        request: () => ({
          method: () => req.method,
          url: () => req.url,
          postDataJSON: () => req.body ?? null,
        }),
        fulfill: async (response: { status?: number; body?: string; json?: unknown }) => {
          result = {
            status: response.status ?? 200,
            body:
              response.body !== undefined ? response.body : JSON.stringify(response.json ?? null),
          };
        },
        fallback: async () => {
          fellBack = true;
        },
      });
      if (!fellBack && result !== null) return result;
    }
    return null;
  }

  return { page, request };
}

describe("scenario-clock helpers", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("derives calendar days in the requested timezone regardless of ambient TZ", () => {
    // 2026-06-15T05:30:00Z is Monday in UTC, Sunday in America/Los_Angeles.
    const instant = new Date("2026-06-15T05:30:00Z");
    expect(scenarioDay(instant, "UTC")).toBe("2026-06-15");
    expect(scenarioDay(instant, "America/Los_Angeles")).toBe("2026-06-14");
    expect(scenarioDay(instant, "UTC", -1)).toBe("2026-06-14");
    expect(scenarioDay(instant, "UTC", 3)).toBe("2026-06-18");
    expect(scenarioDay(instant, "America/Los_Angeles", 1)).toBe("2026-06-15");
  });

  it("handles DST transitions cleanly in scenarioDay and atScenarioTime", () => {
    // 2026-03-08 is US spring-forward day (PST -> PDT); 18:00 local is PDT (UTC-7).
    expect(atScenarioTime("18:00:00.000", "2026-03-08", "America/Los_Angeles")).toBe(
      "2026-03-09T01:00:00.000Z"
    );
    // 2026-11-01 is US fall-back day (PDT -> PST); 18:00 local is PST (UTC-8).
    expect(atScenarioTime("18:00:00.000", "2026-11-01", "America/Los_Angeles")).toBe(
      "2026-11-02T02:00:00.000Z"
    );
    // UTC ignores Node's America/Los_Angeles TZ completely.
    expect(atScenarioTime("18:00", "2026-06-15", "UTC")).toBe("2026-06-15T18:00:00.000Z");
    expect(atScenarioTime("18:00:00.000", "2026-12-01", "America/New_York")).toBe(
      "2026-12-01T23:00:00.000Z"
    );
  });

  it("onScenarioDay re-dates rows onto the scenario day without mutating inputs", () => {
    const [row] = onScenarioDay(FIXTURE_ROWS, VISUAL_FIXED_NOW, VISUAL_TIME_ZONE);
    expect(row).toEqual({
      id: "res_1",
      date: "2026-06-15",
      startTime: "2026-06-15T18:00:00.000Z",
      endTime: "2026-06-15T19:30:00.000Z",
    });
    expect(FIXTURE_ROWS[0]?.date).toBe("2026-05-17");
  });
});

describe("api-mocks with an explicit scenario clock ignore runner date changes", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  async function captureResponses(runnerNow: Date) {
    vi.useFakeTimers();
    vi.setSystemTime(runnerNow);
    const { page, request } = createStandinPage();
    const clock = { now: VISUAL_FIXED_NOW, timeZone: VISUAL_TIME_ZONE };
    await mockApi(page, clock);
    await mockPublicInvite(page, clock);
    await mockPublicProposal(page, clock);
    const bus = {
      publish: vi.fn(),
      size: () => 0,
      whenPast: async () => {},
      since: () => [],
    };
    await mockNightOfManage(
      page,
      bus,
      {
        id: "res_night",
        startTime: "2026-06-15T18:30:00.000Z",
        endTime: "2026-06-15T20:00:00.000Z",
        partySize: 2,
        guestName: "Priya",
      },
      clock
    );

    const probes: RecordedRequest[] = [
      { method: "GET", url: "http://localhost:3002/api/v1/venues?page=1" },
      { method: "GET", url: "http://localhost:3002/api/v1/reservations?date=2026-06-15" },
      { method: "GET", url: "http://localhost:3002/api/v1/reservations/me?page=1&limit=10" },
      { method: "GET", url: "http://localhost:3002/api/v1/reservations/res_e2e_001" },
      { method: "GET", url: "http://localhost:3002/api/v1/deposits?venueId=ven_e2e_001" },
      { method: "GET", url: "http://localhost:3002/api/v1/availability/ven_e2e_001?partySize=2" },
      {
        method: "GET",
        url: "http://localhost:3002/public/v1/venues/e2e-test-bistro/availability?partySize=2",
      },
      {
        method: "POST",
        url: "http://localhost:3002/api/v1/venues/ven_e2e_001/availability/v2/preview",
        body: {},
      },
      {
        method: "GET",
        url: "http://localhost:3002/api/v1/reservations/metrics/lost-demand?venueId=ven_e2e_001",
      },
      {
        method: "GET",
        url: "http://localhost:3002/api/v1/reservations/metrics/autopilot-proposals?venueId=ven_e2e_001",
      },
      { method: "GET", url: "http://localhost:3002/public/v1/invites/tok_1" },
      { method: "GET", url: "http://localhost:3002/public/v1/proposals/tok_1" },
      { method: "GET", url: "http://localhost:3002/public/v1/reservations/manage?token=tok_1" },
      {
        method: "POST",
        url: "http://localhost:3002/api/v1/reservations/walk-in",
        body: { partySize: 2, guestName: "Walk In" },
      },
    ];

    const out: Record<string, string | null> = {};
    for (const probe of probes) {
      const res = await request(probe);
      out[`${probe.method} ${probe.url}`] = res?.body ?? null;
    }
    return out;
  }

  it("returns byte-identical payloads across Sunday and Tuesday runner dates", async () => {
    const onSunday = await captureResponses(RUNNER_SUNDAY);
    const onTuesday = await captureResponses(RUNNER_TUESDAY);
    expect(onTuesday).toEqual(onSunday);

    const venues = JSON.parse(onSunday["GET http://localhost:3002/api/v1/venues?page=1"]!);
    expect(venues.data[0].ianaTimezone).toBe("UTC");

    const reservations = JSON.parse(
      onSunday["GET http://localhost:3002/api/v1/reservations?date=2026-06-15"]!
    );
    expect(reservations.data[0].date).toBe("2026-06-15");
    expect(reservations.data[0].startTime).toBe("2026-06-15T18:00:00.000Z");

    const myReservations = JSON.parse(
      onSunday["GET http://localhost:3002/api/v1/reservations/me?page=1&limit=10"]!
    );
    expect(myReservations.data[0].date).toBe("2026-06-15");

    const oneReservation = JSON.parse(
      onSunday["GET http://localhost:3002/api/v1/reservations/res_e2e_001"]!
    );
    expect(oneReservation.data.date).toBe("2026-06-15");

    const v2Preview = JSON.parse(
      onSunday["POST http://localhost:3002/api/v1/venues/ven_e2e_001/availability/v2/preview"]!
    );
    expect(v2Preview.data.focusDate).toBe("2026-06-15");

    const lostDemand = JSON.parse(
      onSunday[
        "GET http://localhost:3002/api/v1/reservations/metrics/lost-demand?venueId=ven_e2e_001"
      ]!
    );
    expect(lostDemand.data.from).toBe("2026-05-19");
    expect(lostDemand.data.to).toBe("2026-06-15");

    const autopilot = JSON.parse(
      onSunday[
        "GET http://localhost:3002/api/v1/reservations/metrics/autopilot-proposals?venueId=ven_e2e_001"
      ]!
    );
    expect(autopilot.data.date).toBe("2026-06-15");

    const invite = JSON.parse(onSunday["GET http://localhost:3002/public/v1/invites/tok_1"]!);
    expect(invite.data.date).toBe("2026-06-18");

    const proposal = JSON.parse(onSunday["GET http://localhost:3002/public/v1/proposals/tok_1"]!);
    expect(proposal.data.date).toBe("2026-06-29");

    const manage = JSON.parse(
      onSunday["GET http://localhost:3002/public/v1/reservations/manage?token=tok_1"]!
    );
    expect(manage.data.reservation.date).toBe("2026-06-15");
    expect(manage.data.venue.ianaTimezone).toBe("UTC");
  });
});
