import { describe, it, expect, vi, beforeEach } from "vitest";
import { ApiClient, ApiClientError } from "./client.js";
import { AvailabilityClient } from "./availability.js";

const mockFetch = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", mockFetch);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const client = () =>
  new AvailabilityClient(new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 }));

const CONFIG_V2 = {
  venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
  weeklySchedules: [{ id: "ws-1", name: "Regular", isDefault: true }],
  weeklyScheduleServices: [],
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

const CLOSED_TARGET = {
  kind: "exception" as const,
  exception: {
    id: "ex-1",
    kind: "closed" as const,
    startsOn: "2026-12-25",
    endsOn: "2026-12-25",
    source: "manual" as const,
  },
};

const PREVIEW_RESULT = {
  version: 2,
  days: [{ serviceDate: "2026-11-01", added: [1050], removed: [] }],
  focusDay: {
    serviceDate: "2026-11-01",
    label: "Regular",
    scheduleId: "ws-1",
    serviceCount: 0,
    closures: [],
    bookingOpen: { online: true, phone: true, waitlist: true },
    services: [],
  },
  stranded: { total: 0, offset: 0, items: [] },
};

describe("AvailabilityClient V2 config & closure API", () => {
  beforeEach(() => mockFetch.mockReset());

  it("stayMinutes asks how long a party starting then stays (#14745)", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { minutes: 150 } }));

    expect(await client().stayMinutes("v1", "2026-11-06T19:00:00.000Z", 4)).toBe(150);

    const url = new URL(String(mockFetch.mock.calls[0]![0]));
    expect(url.pathname).toBe("/api/v1/venues/v1/availability/stay");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      start: "2026-11-06T19:00:00.000Z",
      partySize: "4",
    });
  });

  it("getConfigV2 reads /api/v1/venues/:id/availability/v2/config", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { config: CONFIG_V2, version: 2, source: "rows" } })
    );

    const state = await client().getConfigV2("v1");

    expect(state).toEqual({ config: CONFIG_V2, version: 2, source: "rows" });
    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "https://api.test.com/api/v1/venues/v1/availability/v2/config"
    );
  });

  it("saveConfigV2 PUTs the body and returns the new version", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { version: 3, changeId: "chg-1" } }));
    const body = {
      expectedVersion: 2,
      changes: { upsert: { weeklySchedules: CONFIG_V2.weeklySchedules }, remove: {} },
    };

    const result = await client().saveConfigV2("v1", body);

    expect(result).toEqual({ version: 3, changeId: "chg-1" });
    const [, init] = mockFetch.mock.calls[0]!;
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it("saveConfigV2 surfaces a version conflict's winning change", async () => {
    const winningChange = {
      id: "chg-9",
      actorId: "auth0|ana",
      at: "2026-10-25T18:42:00.000Z",
      kind: "config",
      summary: "Availability updated",
    };
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        {
          type: "about:blank",
          title: "Conflict",
          status: 409,
          detail: "Availability changed since you loaded it.",
          code: "version-conflict",
          winningChange,
        },
        409
      )
    );

    const error = await client()
      .saveConfigV2("v1", { expectedVersion: 1, changes: {} })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiClientError);
    expect((error as ApiClientError).problemDetails).toMatchObject({
      code: "version-conflict",
      winningChange,
    });
  });

  it("getClosureImpactV2 posts target to /availability/v2/closures/impact", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { reservations: 0, covers: 0, depositsHeld: 0, groups: [] } })
    );

    const res = await client().getClosureImpactV2("v1", CLOSED_TARGET);
    expect(res.reservations).toBe(0);
    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "https://api.test.com/api/v1/venues/v1/availability/v2/closures/impact"
    );
  });

  it("createClosureV2 sends Idempotency-Key and returns result", async () => {
    const result = {
      ruleId: "ex-1",
      version: 3,
      changeId: "ch-1",
      outcomes: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: result }));

    expect(
      await client().createClosureV2("v1", { expectedVersion: 2, target: CLOSED_TARGET }, "key-1")
    ).toEqual(result);
    const [, init] = mockFetch.mock.calls[0]!;
    expect((init?.headers as Record<string, string>)["Idempotency-Key"]).toBe("key-1");
  });

  it("reopenClosureV2 DELETEs with tellCancelledGuests, optional seen and date", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { version: 4, changeId: "ch-2" } }));

    expect(
      await client().reopenClosureV2("v1", "ex-1", false, undefined, CLOSED_TARGET, "2026-12-25")
    ).toEqual({ version: 4, changeId: "ch-2" });
    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "https://api.test.com/api/v1/venues/v1/availability/v2/closures/ex-1"
    );
  });

  it("previewConfigV2 posts draft to /availability/v2/preview", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: PREVIEW_RESULT }));

    const preview = await client().previewConfigV2("v1", {
      draft: { changes: {} },
      scope: ["2026-11-01"],
      focusDate: "2026-11-01",
    });

    expect(preview).toEqual(PREVIEW_RESULT);
    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "https://api.test.com/api/v1/venues/v1/availability/v2/preview"
    );
  });

  it("listDays reads the range from the days endpoint", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: [] }));
    await client().listDays("v1", { from: "2026-11-01", to: "2026-11-30" });
    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "https://api.test.com/api/v1/venues/v1/availability/days?from=2026-11-01&to=2026-11-30"
    );
  });
});
