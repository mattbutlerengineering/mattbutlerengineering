import { unwrapMcpResult } from "./mcp-result.js";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import { captureHandledError } from "@mbe/sentry/node";
import { registerWriteTools, type WriteToolDeps } from "./mcp-write-tools.js";
import { fakeUpdateWithWarning } from "./update-with-warning.test-helper.js";

vi.mock("@mbe/sentry/node", () => ({ captureHandledError: vi.fn() }));

/**
 * `mcp-write-tools.ts` had no tests (#9781 shipped it untested): the only guard on
 * whether an MCP write tool runs with user-approved input, on the venue it was
 * previewed for, and never without a valid confirmToken, was manual review.
 */

function createMockLogger(): FastifyBaseLogger {
  return {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
    trace: vi.fn(),
    child: vi.fn(),
    silent: vi.fn(),
    level: "info",
  } as unknown as FastifyBaseLogger;
}

/** Open every day, 17:00 to 02:00. */
const lateConfig = {
  venueServices: [{ id: "vs1", name: "Dinner", position: 0 }],
  weeklySchedules: [{ id: "ws1", name: "Default", isDefault: true }],
  weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    id: `wss${weekday}`,
    weeklyScheduleId: "ws1",
    venueServiceId: "vs1",
    weekday,
    opensAt: 1020,
    lastSeatingAt: 1500,
    closesAt: 1560,
    seating: { version: 1, interval: 15 },
    bookingTypes: ["online"],
  })),
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

function createMockApiClient() {
  return {
    availability: {
      getConfigV2: vi.fn().mockResolvedValue({ version: 3, config: lateConfig }),
      getClosureImpactV2: vi.fn(),
      createClosureV2: vi.fn(),
      reopenClosureV2: vi.fn(),
    },
    tables: { list: vi.fn() },
    venues: { get: vi.fn() },
    reservations: { get: vi.fn(), update: vi.fn(), updateWithWarning: fakeUpdateWithWarning() },
  };
}

type Handler = (
  args: Record<string, unknown>
) => Promise<{ content: { type: "text"; text: string }[]; isError?: boolean }>;

function registerHandlers(api: ReturnType<typeof createMockApiClient>) {
  const handlers: Record<string, Handler> = {};
  const server = {
    registerTool: (name: string, _config: unknown, handler: Handler) => {
      handlers[name] = handler;
    },
  };
  const deps: WriteToolDeps = {
    accessToken: "test-access-token",
    createApi: () => api as never,
    api: api as never,
    log: createMockLogger(),
    tokenId: "deadbeef",
  };
  registerWriteTools(server as never, deps);
  return Object.assign(handlers, { log: deps.log });
}

function body(result: Awaited<ReturnType<Handler>>): Record<string, unknown> {
  return unwrapMcpResult(result.content[0]!.text) as Record<string, unknown>;
}

function callLines(log: FastifyBaseLogger) {
  return vi
    .mocked(log.info)
    .mock.calls.filter((c) => c[1] === "mcp tool call")
    .map((c) => c[0] as Record<string, unknown>);
}

describe("mcp write call log (ADR-052 O1, #11900)", () => {
  const RES = {
    id: "res-1",
    venueId: "venue-1",
    guestName: "Ann Guestwell",
    startTime: "2026-12-01T19:00:00Z",
    endTime: "2026-12-01T21:00:00Z",
    partySize: 2,
    tableId: "t-1",
  };
  const refusal403 = () =>
    Object.assign(new Error("403"), {
      problemDetails: { type: "about:blank", title: "Refused", status: 403, detail: "No." },
    });

  it("logs ok for a preview, with the token id and no guest data or tokens", async () => {
    const api = createMockApiClient();
    api.venues.get.mockResolvedValue({ ianaTimezone: "UTC" });
    api.reservations.get.mockResolvedValue(RES);
    const handlers = registerHandlers(api);
    const preview = body(
      await handlers["modify_reservation"]!({
        venueId: "venue-1",
        reservationId: "res-1",
        partySize: 4,
      })
    );
    const lines = callLines(handlers.log);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      tool: "modify_reservation",
      venueId: "venue-1",
      tokenId: "deadbeef",
      outcome: "ok",
    });
    const raw = JSON.stringify(vi.mocked(handlers.log.info).mock.calls);
    expect(raw).not.toContain("Ann Guestwell");
    expect(raw).not.toContain("test-access-token");
    expect(raw).not.toContain(String(preview["confirmToken"]));
  });

  it("logs error, not refused, when the preview read hits an outage", async () => {
    const api = createMockApiClient();
    api.venues.get.mockResolvedValue({ ianaTimezone: "UTC" });
    api.reservations.get.mockRejectedValue(new Error("db down"));
    const handlers = registerHandlers(api);
    await handlers["modify_reservation"]!({
      venueId: "venue-1",
      reservationId: "res-1",
      partySize: 4,
    });
    expect(callLines(handlers.log)[0]).toMatchObject({ outcome: "error" });
  });

  it("logs refused when the preview is refused", async () => {
    const api = createMockApiClient();
    api.venues.get.mockResolvedValue({ ianaTimezone: "UTC" });
    api.reservations.get.mockResolvedValue({ ...RES, venueId: "other" });
    const handlers = registerHandlers(api);
    await handlers["modify_reservation"]!({
      venueId: "venue-1",
      reservationId: "res-1",
      partySize: 4,
    });
    expect(callLines(handlers.log)[0]).toMatchObject({ outcome: "refused" });
  });

  it("logs refused for a bad confirmToken", async () => {
    const api = createMockApiClient();
    api.venues.get.mockResolvedValue({ ianaTimezone: "UTC" });
    const handlers = registerHandlers(api);
    await handlers["modify_reservation"]!({ venueId: "venue-1", confirmToken: "nope" });
    expect(callLines(handlers.log)[0]).toMatchObject({ outcome: "refused" });
  });

  async function confirmWith(updateErr: unknown) {
    const api = createMockApiClient();
    api.venues.get.mockResolvedValue({ ianaTimezone: "UTC" });
    api.reservations.get.mockResolvedValue(RES);
    api.reservations.update.mockRejectedValue(updateErr);
    const handlers = registerHandlers(api);
    const preview = body(
      await handlers["modify_reservation"]!({
        venueId: "venue-1",
        reservationId: "res-1",
        partySize: 4,
      })
    );
    await handlers["modify_reservation"]!({
      venueId: "venue-1",
      confirmToken: preview["confirmToken"],
    });
    const line = callLines(handlers.log)[1];
    const raw = JSON.stringify(vi.mocked(handlers.log.info).mock.calls);
    // The confirm token and the guest name never reach the call-log line, whatever the outcome.
    expect(raw).not.toContain(String(preview["confirmToken"]));
    expect(raw).not.toContain("Ann Guestwell");
    return line;
  }

  it("logs error when a confirmed write hits an outage", async () => {
    expect(await confirmWith(new Error("timeout"))).toMatchObject({ outcome: "error" });
  });

  it("logs refused when a confirmed write is refused by the server", async () => {
    expect(await confirmWith(refusal403())).toMatchObject({
      tool: "modify_reservation",
      tokenId: "deadbeef",
      outcome: "refused",
    });
  });
});

describe("mcp write tools", () => {
  it("previews a reservation move without writing, and signs a confirmToken over it", async () => {
    const api = createMockApiClient();
    api.venues.get.mockResolvedValue({ ianaTimezone: "UTC" });
    api.reservations.get.mockResolvedValue({
      id: "res-1",
      venueId: "venue-1",
      guestName: "Ann",
      startTime: "2026-12-01T19:00:00Z",
      endTime: "2026-12-01T21:00:00Z",
      partySize: 2,
      tableId: "t-1",
    });
    const handlers = registerHandlers(api);

    const result = await handlers["modify_reservation"]!({
      venueId: "venue-1",
      reservationId: "res-1",
      partySize: 4,
    });
    const parsed = body(result);

    expect(result.isError).toBeUndefined();
    expect(parsed["status"]).toBe("preview");
    expect(parsed["preview"]).toMatchObject({ reservationId: "res-1", changes: { partySize: 4 } });
    expect(typeof parsed["confirmToken"]).toBe("string");
    expect(api.reservations.update).not.toHaveBeenCalled();
  });

  it("refuses to preview a reservation that belongs to another venue", async () => {
    const api = createMockApiClient();
    api.venues.get.mockResolvedValue({ ianaTimezone: "UTC" });
    api.reservations.get.mockResolvedValue({
      id: "res-1",
      venueId: "other-venue",
      guestName: "Ann",
      startTime: "2026-12-01T19:00:00Z",
      endTime: "2026-12-01T21:00:00Z",
      partySize: 2,
      tableId: "t-1",
    });
    const handlers = registerHandlers(api);

    const result = await handlers["modify_reservation"]!({
      venueId: "venue-1",
      reservationId: "res-1",
      partySize: 4,
    });
    const parsed = body(result);

    expect(result.isError).toBe(true);
    expect(parsed["error"]).toMatch(/does not belong to this venue/);
    expect(parsed["nothingChanged"]).toBe(true);
  });

  it("refuses an invalid confirmToken without ever reaching the write path", async () => {
    const api = createMockApiClient();
    api.venues.get.mockResolvedValue({ ianaTimezone: "UTC" });
    const handlers = registerHandlers(api);

    const result = await handlers["resume_tables"]!({
      venueId: "venue-1",
      tables: ["Patio 2"],
      confirmToken: "not-a-real.token",
    });
    const parsed = body(result);

    expect(result.isError).toBe(true);
    expect(parsed["error"]).toMatch(/isn't valid/);
    expect(api.tables.list).not.toHaveBeenCalled();
    expect(api.availability.reopenClosureV2).not.toHaveBeenCalled();
  });

  it("previews a pause from the night still running, after midnight (#14390)", async () => {
    // Nov 2, 00:30 in Los Angeles: the Nov 1 dinner runs until 02:00.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-02T08:30:00.000Z") });
    try {
      const api = createMockApiClient();
      api.venues.get.mockResolvedValue({ ianaTimezone: "America/Los_Angeles" });
      api.tables.list.mockResolvedValue({ data: [{ id: "t-1", name: "Patio 2" }] });
      api.availability.getClosureImpactV2.mockResolvedValue({
        reservations: 0,
        covers: 0,
        groups: [],
      });

      const parsed = body(
        await registerHandlers(api)["pause_tables"]!({
          venueId: "venue-1",
          tables: ["Patio 2"],
          until: "2026-11-01",
        })
      );

      expect(parsed["preview"]).toMatchObject({ from: "2026-11-01", until: "2026-11-01" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses to preview a table pause that would affect existing bookings", async () => {
    const api = createMockApiClient();
    api.venues.get.mockResolvedValue({ ianaTimezone: "UTC" });
    api.tables.list.mockResolvedValue({ data: [{ id: "t-1", name: "Patio 2" }] });
    api.availability.getClosureImpactV2.mockResolvedValue({
      reservations: 2,
      covers: 5,
      groups: [{ date: "2026-12-05" }],
    });
    const handlers = registerHandlers(api);

    const result = await handlers["pause_tables"]!({
      venueId: "venue-1",
      tables: ["Patio 2"],
      until: "until reopened",
    });
    const parsed = body(result);

    expect(result.isError).toBe(true);
    expect(parsed["needsDecisions"]).toBe(true);
    expect(parsed["nothingChanged"]).toBe(true);
    expect(parsed["confirmToken"]).toBeUndefined();
    expect(api.availability.createClosureV2).not.toHaveBeenCalled();
  });

  it("executes exactly the previewed V2 table pause block once confirmed, ignoring re-sent arguments", async () => {
    const api = createMockApiClient();
    api.venues.get.mockResolvedValue({ ianaTimezone: "UTC" });
    api.tables.list.mockResolvedValue({ data: [{ id: "t-1", name: "Patio 2" }] });
    api.availability.getClosureImpactV2.mockResolvedValue({
      reservations: 0,
      covers: 0,
      groups: [],
    });
    api.availability.getConfigV2.mockResolvedValue({
      version: 3,
      config: {
        venueServices: [],
        weeklySchedules: [],
        weeklyScheduleServices: [],
        dateExceptions: [],
        availabilityBlocks: [],
        availabilityBlockTables: [],
      },
    });
    api.availability.createClosureV2.mockResolvedValue({
      ruleId: "block-1",
      version: 4,
      changeId: "change-1",
      outcomes: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
    });
    const handlers = registerHandlers(api);

    const preview = body(
      await handlers["pause_tables"]!({
        venueId: "venue-1",
        tables: ["Patio 2"],
        until: "until reopened",
      })
    );
    expect(preview["status"]).toBe("preview");

    const confirmed = await handlers["pause_tables"]!({
      venueId: "venue-1",
      tables: ["A different table"],
      until: "2026-01-01",
      confirmToken: preview["confirmToken"],
    });
    const parsed = body(confirmed);

    expect(confirmed.isError).toBeUndefined();
    expect(parsed["saved"]).toBe(true);
    expect(api.availability.createClosureV2).toHaveBeenCalledTimes(1);
    const [, closurePayload] = api.availability.createClosureV2.mock.calls[0]!;
    expect(
      (
        closurePayload as {
          target: { kind: string; block: { targetKind: string; tableIds: string[] } };
        }
      ).target
    ).toMatchObject({
      kind: "block",
      block: {
        targetKind: "table",
        tableIds: ["t-1"],
        window: null,
        repeatWeekdays: [],
      },
    });
  });

  describe("Sentry capture (#11146)", () => {
    beforeEach(() => {
      vi.mocked(captureHandledError).mockClear();
    });

    it("captures an unexpected venue lookup failure with the tool and venue tags", async () => {
      const api = createMockApiClient();
      const boom = new Error("db down");
      api.venues.get.mockRejectedValue(boom);
      const handlers = registerHandlers(api);

      const result = await handlers["pause_tables"]!({
        venueId: "venue-1",
        tables: ["T1"],
        until: "2026-01-01",
      });

      expect(result.isError).toBe(true);
      expect(captureHandledError).toHaveBeenCalledWith(boom, {
        tool: "pause_tables",
        venueId: "venue-1",
      });
    });

    it("captures a failed reservation read while previewing a move", async () => {
      const api = createMockApiClient();
      const boom = new Error("reservations down");
      api.venues.get.mockResolvedValue({ ianaTimezone: "UTC" });
      api.reservations.get.mockRejectedValue(boom);
      const handlers = registerHandlers(api);

      const result = await handlers["modify_reservation"]!({
        venueId: "venue-1",
        reservationId: "res-1",
        partySize: 4,
      });

      expect(result.isError).toBe(true);
      expect(captureHandledError).toHaveBeenCalledWith(boom, {
        tool: "modify_reservation",
        venueId: "venue-1",
      });
    });

    it.each(["pause_tables", "resume_tables"])(
      "captures a failed table read while previewing %s",
      async (tool) => {
        const api = createMockApiClient();
        const boom = new Error("tables down");
        api.venues.get.mockResolvedValue({ ianaTimezone: "UTC" });
        api.tables.list.mockRejectedValue(boom);
        const handlers = registerHandlers(api);

        const result = await handlers[tool]!({
          venueId: "venue-1",
          tables: ["T1"],
          ...(tool === "pause_tables" ? { until: "2099-01-01" } : {}),
        });

        expect(result.isError).toBe(true);
        expect(body(result)).not.toHaveProperty("unsure");
        expect(body(result)["error"]).toMatch(/Nothing was changed/);
        expect(captureHandledError).toHaveBeenCalledWith(boom, { tool, venueId: "venue-1" });
      }
    );

    it("does not capture a refusal", async () => {
      const api = createMockApiClient();
      api.venues.get.mockRejectedValue(
        Object.assign(new Error("403"), {
          problemDetails: { type: "about:blank", title: "Refused", status: 403, detail: "No." },
        })
      );
      const handlers = registerHandlers(api);

      await handlers["resume_tables"]!({ venueId: "venue-1", tables: ["T1"] });

      expect(captureHandledError).not.toHaveBeenCalled();
    });
  });
});

describe("the move preview shows where the booking lands (#14606)", () => {
  /** 23:00 to 00:30 on Friday 4 December 2026 in New York. */
  const FRIDAY = {
    id: "res-1",
    venueId: "venue-1",
    guestName: "Ann",
    date: "2026-12-04",
    startTime: "2026-12-05T04:00:00.000Z",
    endTime: "2026-12-05T05:30:00.000Z",
    partySize: 2,
    tableId: "t-1",
    notes: null,
  };
  const preview = async (changes: Record<string, unknown>) => {
    const api = createMockApiClient();
    api.venues.get.mockResolvedValue({ ianaTimezone: "America/New_York" });
    api.reservations.get.mockResolvedValue(FRIDAY);
    const result = await registerHandlers(api)["modify_reservation"]!({
      venueId: "venue-1",
      reservationId: "res-1",
      ...changes,
    });
    return { result, body: body(result) };
  };

  it("gives the current and new date and times on the venue's clock", async () => {
    const { body: shown } = await preview({ startTime: "00:30" });

    expect(shown["preview"]).toMatchObject({
      timeZone: "America/New_York",
      current: { localDate: "2026-12-04", localStartTime: "23:00", localEndTime: "00:30" },
      becomes: { localDate: "2026-12-05", localStartTime: "00:30", localEndTime: "02:00" },
    });
  });

  it("names no new time when only the party changes", async () => {
    const { body: shown } = await preview({ partySize: 4 });

    expect(shown["preview"]).not.toHaveProperty("becomes");
  });

  it.each([{ startTime: "late" }, { partySize: 2 }])(
    "refuses %o at the preview, with no token",
    async (changes) => {
      const { result, body: shown } = await preview(changes);

      expect(result.isError).toBe(true);
      expect(shown).not.toHaveProperty("confirmToken");
    }
  );
});
