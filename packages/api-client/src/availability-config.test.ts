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

const CONFIG = {
  schedules: [{ id: "sch-1", name: "Regular", kind: "regular", isRegular: true }],
  venueServices: [],
  scheduleServices: [],
  assignments: [],
  dateRules: [],
};

const PREVIEW_RESULT = {
  version: 2,
  days: [{ serviceDate: "2026-11-01", added: [1050], removed: [] }],
  focusDay: {
    serviceDate: "2026-11-01",
    label: "Regular",
    scheduleId: "sch-1",
    serviceCount: 0,
    closures: [],
    bookingOpen: { online: true, phone: true, waitlist: true },
    services: [],
  },
  stranded: { total: 0, offset: 0, items: [] },
};

describe("AvailabilityClient config API", () => {
  beforeEach(() => mockFetch.mockReset());

  it("getConfig reads /api/v1/venues/:id/availability/config", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { config: CONFIG, version: 2, source: "rows" } })
    );

    const state = await client().getConfig("v1");

    expect(state).toEqual({ config: CONFIG, version: 2, source: "rows" });
    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "https://api.test.com/api/v1/venues/v1/availability/config"
    );
  });

  it("saveConfig PUTs the body and returns the new version", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { version: 3, changeId: "chg-1" } }));
    const body = { expectedVersion: 2, changes: { upsert: { schedules: CONFIG.schedules } } };

    const result = await client().saveConfig("v1", body as never);

    expect(result).toEqual({ version: 3, changeId: "chg-1" });
    const [, init] = mockFetch.mock.calls[0]!;
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it("saveConfig surfaces a version conflict's winning change", async () => {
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
      .saveConfig("v1", { expectedVersion: 1, changes: {} } as never)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiClientError);
    expect((error as ApiClientError).problemDetails).toMatchObject({
      code: "version-conflict",
      winningChange,
    });
  });

  it("listDays reads the range from the days endpoint", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: [] }));

    await client().listDays("v1", { from: "2026-11-01", to: "2026-11-30" });

    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "https://api.test.com/api/v1/venues/v1/availability/days?from=2026-11-01&to=2026-11-30"
    );
  });

  it("traceDay reads one date's trace for a party size", async () => {
    const trace = {
      serviceDate: "2026-11-06",
      partySize: 4,
      channel: "online",
      day: {
        serviceDate: "2026-11-06",
        scheduleId: null,
        services: [],
        closures: [],
        bookingOpen: { online: true, phone: true, waitlist: true },
        explanation: [],
      },
      times: [],
      basis: "current_rules",
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: trace }));

    const result = await client().traceDay("v1", { date: "2026-11-06", partySize: 4 });

    expect(result).toEqual(trace);
    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "https://api.test.com/api/v1/venues/v1/availability/trace?date=2026-11-06&partySize=4"
    );
  });

  it("walkRequest reads one request's walk through the pipeline", async () => {
    const walk = {
      request: { date: "2026-11-06", time: "19:00", partySize: 4, channel: "phone" },
      outcome: "available",
      softLimits: [],
      serviceDate: "2026-11-06",
      minute: 1140,
      steps: [{ gate: "venue_gate", index: 1, status: "pass", facts: { channel: "phone" } }],
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: walk }));

    const result = await client().walkRequest("v1", {
      date: "2026-11-06",
      time: "19:00",
      partySize: 4,
      channel: "phone",
    });

    expect(result).toEqual(walk);
    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "https://api.test.com/api/v1/venues/v1/availability/walk?date=2026-11-06&time=19%3A00&partySize=4&channel=phone"
    );
  });

  it("listChanges reads a filtered page of the history endpoint", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { total: 0, offset: 0, items: [] } }));

    const page = await client().listChanges("v1", { kind: "config", limit: 10, offset: 20 });

    expect(page).toEqual({ total: 0, offset: 0, items: [] });
    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "https://api.test.com/api/v1/venues/v1/availability/changes?kind=config&limit=10&offset=20"
    );
  });

  it("revertChange POSTs the expected version and surfaces guests-notified", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { version: 5, changeId: "chg-2" } }));

    const saved = await client().revertChange("v1", "chg-1", 4);

    expect(saved).toEqual({ version: 5, changeId: "chg-2" });
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/api/v1/venues/v1/availability/changes/chg-1/revert");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ expectedVersion: 4 });

    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        {
          type: "about:blank",
          title: "Conflict",
          status: 409,
          detail: "x",
          code: "guests-notified",
        },
        409
      )
    );
    const error = await client()
      .revertChange("v1", "chg-1", 5)
      .catch((e: unknown) => e);
    expect((error as ApiClientError).problemDetails).toMatchObject({ code: "guests-notified" });
  });

  it("getClosureImpact POSTs the draft rule to /closures/impact", async () => {
    const impact = { reservations: 0, covers: 0, depositsHeld: 0, groups: [] };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: impact }));
    const rule = {
      id: "dr-new",
      kind: "closure",
      targetKind: "venue",
      startsOn: "2026-12-24",
      endsOn: "2026-12-24",
    } as const;

    const result = await client().getClosureImpact("v1", rule);

    expect(result).toEqual(impact);
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/api/v1/venues/v1/closures/impact");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ rule });
  });

  it("getClosureImpact sends the rows a series edit replaces", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { reservations: 0, covers: 0, depositsHeld: 0, groups: [] } })
    );
    const rule = {
      id: "s2",
      kind: "closure",
      targetKind: "venue",
      startsOn: "2026-12-10",
    } as const;
    const alongside = { upsert: [], remove: ["s1"] };

    await client().getClosureImpact("v1", rule, alongside);

    expect(JSON.parse(String(mockFetch.mock.calls[0]![1]?.body))).toEqual({ rule, alongside });
  });

  it("createClosure POSTs the body with the Idempotency-Key header", async () => {
    const result = {
      ruleId: "dr-new",
      version: 5,
      changeId: "chg-1",
      outcomes: { cancel: 1, move: 0, keep_notify: 0, keep_silent: 0 },
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: result }));
    const body = {
      expectedVersion: 4,
      rule: {
        id: "dr-new",
        kind: "closure" as const,
        targetKind: "venue" as const,
        startsOn: "2026-12-24",
        endsOn: "2026-12-24",
      },
      decisions: [{ groupKey: "2026-12-24:closed", action: "cancel" as const }],
    };

    expect(await client().createClosure("v1", body, "key-1")).toEqual(result);

    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/api/v1/venues/v1/closures");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("Idempotency-Key")).toBe("key-1");
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it("createClosures POSTs every item to the batch route with one Idempotency-Key", async () => {
    const results = {
      version: 6,
      results: [
        {
          ruleId: "dr-a",
          version: 5,
          changeId: "chg-1",
          outcomes: { cancel: 1, move: 0, keep_notify: 0, keep_silent: 0 },
        },
        {
          ruleId: "dr-b",
          version: 6,
          changeId: "chg-2",
          outcomes: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
        },
      ],
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: results }));
    const item = (id: string, date: string) => ({
      rule: {
        id,
        kind: "closure" as const,
        targetKind: "venue" as const,
        startsOn: date,
        endsOn: date,
      },
      decisions: [],
    });
    const body = {
      expectedVersion: 4,
      items: [item("dr-a", "2026-12-24"), item("dr-b", "2026-12-25")],
    };

    expect(await client().createClosures("v1", body, "key-9")).toEqual(results);

    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/api/v1/venues/v1/closures/batch");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("Idempotency-Key")).toBe("key-9");
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it("reopenClosure DELETEs the rule with tellCancelledGuests", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { version: 6, changeId: "chg-2" } }));

    expect(await client().reopenClosure("v1", "dr-new", true)).toEqual({
      version: 6,
      changeId: "chg-2",
    });

    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/api/v1/venues/v1/closures/dr-new");
    expect(init?.method).toBe("DELETE");
    expect(JSON.parse(String(init?.body))).toEqual({ tellCancelledGuests: true });
  });

  it("reopenClosure sends what the caller saw of the rule, when it has it", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { version: 6, changeId: "chg-2" } }));
    const seen = {
      rule: {
        id: "dr-new",
        kind: "closure" as const,
        targetKind: "venue" as const,
        startsOn: "2026-12-24",
        endsOn: "2026-12-24",
      },
      children: [],
    };

    await client().reopenClosure("v1", "dr-new", false, undefined, seen);

    const [, init] = mockFetch.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toEqual({ tellCancelledGuests: false, seen });
  });

  it("reopenClosure sends the one date to reopen, only when there is one", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { version: 6, changeId: "chg-2" } }));
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { version: 7, changeId: "chg-3" } }));
    const seen = {
      rule: {
        id: "dr-new",
        kind: "closure" as const,
        targetKind: "venue" as const,
        startsOn: "2026-12-24",
        endsOn: "2026-12-27",
      },
      children: [],
    };

    await client().reopenClosure("v1", "dr-new", false, undefined, seen, "2026-12-25");
    await client().reopenClosure("v1", "dr-new", false, undefined, seen);

    const bodies = mockFetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies[0]).toEqual({ tellCancelledGuests: false, seen, date: "2026-12-25" });
    expect(bodies[1]).not.toHaveProperty("date");
  });

  it("listClosures GETs the per-closure summaries", async () => {
    const summary = {
      ruleId: "dr-1",
      total: 3,
      cancelled: 3,
      sent: 2,
      rebooked: 1,
      unreachable: 0,
      refundFailed: 1,
      refundPending: 0,
      refundFailures: [
        { outcomeId: "out-1", guestName: "Rivera", amountCents: 4000, currency: "usd" },
      ],
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: [summary] }));

    expect(await client().listClosures("v1")).toEqual([summary]);
    expect(mockFetch.mock.calls[0]![0]).toBe("https://api.test.com/api/v1/venues/v1/closures");
  });

  it("closureCallList GETs one closure's call list", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: [] }));

    expect(await client().closureCallList("v1", "dr-1")).toEqual([]);
    expect(mockFetch.mock.calls[0]![0]).toBe(
      "https://api.test.com/api/v1/venues/v1/closures/dr-1/call-list"
    );
  });

  it("retryClosureRefunds POSTs to the refund retry route", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { enqueued: 2 } }));

    expect(await client().retryClosureRefunds("v1", "dr-1")).toEqual({ enqueued: 2 });

    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/api/v1/venues/v1/closures/dr-1/refunds/retry");
    expect(init?.method).toBe("POST");
  });

  it("setTonight POSTs the change to /tonight", async () => {
    const result = {
      ruleId: "t-1",
      version: 5,
      changeId: "chg-1",
      serviceDate: "2026-10-25",
      expiresAt: "2026-10-26T11:00:00.000Z",
      outcomes: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: result }));
    const body = {
      expectedVersion: 4,
      ruleId: "t-1",
      change: { type: "pause_online" as const },
    };

    expect(await client().setTonight("v1", body)).toEqual(result);

    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/api/v1/venues/v1/tonight");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it("endTonight DELETEs /tonight/:ruleId", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { version: 6, changeId: "chg-2" } }));

    expect(await client().endTonight("v1", "t-1")).toEqual({ version: 6, changeId: "chg-2" });

    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/api/v1/venues/v1/tonight/t-1");
    expect(init?.method).toBe("DELETE");
  });

  it("checkBooking posts the phone booking to the check endpoint and returns the verdict", async () => {
    const verdict = { kind: "soft", limits: ["pacing"], message: "This booking is over." };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: verdict }));
    const body = {
      start: "2026-11-06T19:00:00.000Z",
      end: "2026-11-06T20:30:00.000Z",
      partySize: 4,
      channel: "phone",
    } as const;

    const result = await client().checkBooking("v1", body);

    expect(result).toEqual(verdict);
    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "https://api.test.com/api/v1/venues/v1/availability/check"
    );
    expect(mockFetch.mock.calls[0]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify(body),
    });
  });

  it("previewConfig POSTs the draft and returns the preview", async () => {
    const result = PREVIEW_RESULT;
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: result }));
    const body = {
      draft: { changes: { upsert: {}, remove: {} } },
      scope: { from: "2026-11-01" },
      focusDate: "2026-11-01",
    };

    const preview = await client().previewConfig("v1", body as never);

    expect(preview).toEqual(result);
    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "https://api.test.com/api/v1/venues/v1/availability/preview"
    );
    expect(mockFetch.mock.calls[0]?.[1]?.method).toBe("POST");
  });

  it("previewConfig retries a gateway failure, since a preview writes nothing", async () => {
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation((fn) => {
      queueMicrotask(fn as () => void);
      return 0 as unknown as ReturnType<typeof setTimeout>;
    });
    try {
      mockFetch
        .mockResolvedValueOnce(jsonResponse({ title: "Bad Gateway", status: 502 }, 502))
        .mockResolvedValueOnce(jsonResponse({ data: PREVIEW_RESULT }));
      const retrying = new AvailabilityClient(
        new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 1 })
      );

      await retrying.previewConfig("v1", {} as never);

      expect(mockFetch).toHaveBeenCalledTimes(2);
    } finally {
      setTimeoutSpy.mockRestore();
    }
  });
});

describe("AvailabilityClient V2 config & closure API (ADR-041)", () => {
  const CONFIG_V2 = {
    venueServices: [],
    weeklySchedules: [{ id: "ws-1", name: "Default", isDefault: true }],
    weeklyScheduleServices: [],
    dateExceptions: [],
    availabilityBlocks: [],
    availabilityBlockTables: [],
  };

  beforeEach(() => mockFetch.mockReset());

  it("getConfigV2 reads /api/v1/venues/:id/availability/v2/config", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { config: CONFIG_V2, version: 4, source: "rows" } })
    );

    const state = await client().getConfigV2("v1");

    expect(state).toEqual({ config: CONFIG_V2, version: 4, source: "rows" });
    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "https://api.test.com/api/v1/venues/v1/availability/v2/config"
    );
  });

  it("saveConfigV2 PUTs /api/v1/venues/:id/availability/v2/config", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { version: 5, changeId: "chg-2" } }));
    const body = {
      expectedVersion: 4,
      changes: { upsert: { weeklySchedules: CONFIG_V2.weeklySchedules }, remove: {} },
    };

    const result = await client().saveConfigV2("v1", body);

    expect(result).toEqual({ version: 5, changeId: "chg-2" });
    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "https://api.test.com/api/v1/venues/v1/availability/v2/config"
    );
    const [, init] = mockFetch.mock.calls[0]!;
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it("getClosureImpactV2 POSTs target to /availability/v2/closures/impact", async () => {
    const impact = { reservations: 0, covers: 0, depositsHeld: 0, groups: [] };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: impact }));
    const target = {
      kind: "block" as const,
      block: {
        id: "b1",
        targetKind: "table" as const,
        tableIds: ["t1"],
        startsOn: "2026-12-01",
        endsOn: null,
        repeatWeekdays: [],
        excludedDates: [],
        window: null,
        source: "manual" as const,
      },
    };

    const res = await client().getClosureImpactV2("v1", target);

    expect(res).toEqual(impact);
    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "https://api.test.com/api/v1/venues/v1/availability/v2/closures/impact"
    );
    expect(JSON.parse(String(mockFetch.mock.calls[0]?.[1]?.body))).toEqual({ target });
  });

  it("createClosureV2 POSTs with Idempotency-Key to /availability/v2/closures", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        data: {
          ruleId: "b1",
          version: 5,
          changeId: "chg-3",
          outcomes: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
        },
      })
    );
    const body = {
      expectedVersion: 4,
      target: {
        kind: "exception" as const,
        exception: {
          id: "e1",
          kind: "closed" as const,
          startsOn: "2026-12-25",
          endsOn: "2026-12-25",
          source: "manual" as const,
        },
      },
      decisions: [],
    };

    const res = await client().createClosureV2("v1", body, "idem-1");

    expect(res.version).toBe(5);
    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "https://api.test.com/api/v1/venues/v1/availability/v2/closures"
    );
    const headers = mockFetch.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe("idem-1");
  });

  it("reopenClosureV2 DELETEs /availability/v2/closures/:ruleId with optional seen target", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { version: 6, changeId: "chg-4" } }));
    const seen = {
      kind: "exception" as const,
      exception: {
        id: "e1",
        kind: "closed" as const,
        startsOn: "2026-12-25",
        endsOn: "2026-12-25",
        source: "manual" as const,
      },
    };

    const res = await client().reopenClosureV2("v1", "e1", false, { maxRetries: 0 }, seen);

    expect(res).toEqual({ version: 6, changeId: "chg-4" });
    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      "https://api.test.com/api/v1/venues/v1/availability/v2/closures/e1"
    );
    const [, init] = mockFetch.mock.calls[0]!;
    expect(init?.method).toBe("DELETE");
    expect(JSON.parse(String(init?.body))).toEqual({ tellCancelledGuests: false, seen });
  });
});
