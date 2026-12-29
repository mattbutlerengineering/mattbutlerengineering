import { describe, it, expect, vi } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import { createExplainAvailabilityTools } from "./gen-agent-explain-availability-tool.js";

const log = {
  info: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
} as unknown as FastifyBaseLogger;

const toolCtx = {
  toolCallId: "call-1",
  messages: [],
  abortSignal: undefined as never,
  context: undefined as never,
};

const trace = {
  serviceDate: "2026-12-11",
  partySize: 6,
  channel: "online",
  basis: "current_rules",
  day: {
    explanation: [
      {
        kind: "schedule",
        id: "s1",
        label: "Regular week",
        effect: "Dinner 17:00-22:00",
        removalResult: {},
      },
    ],
  },
  times: [
    { serviceId: "d", serviceName: "Dinner", minute: 1020, time: "17:00", outcome: "bookable" },
    {
      serviceId: "d",
      serviceName: "Dinner",
      minute: 1050,
      time: "17:30",
      outcome: "removed",
      reason: {
        code: "pacing",
        scope: "venue",
        limit: 20,
        windowMinutes: 15,
        covers: 18,
        partySize: 6,
      },
    },
    {
      serviceId: "d",
      serviceName: "Dinner",
      minute: 1080,
      time: "18:00",
      outcome: "removed",
      reason: { code: "no_free_table", suitableTables: 3 },
    },
    {
      serviceId: "d",
      serviceName: "Dinner",
      minute: 1110,
      time: "18:30",
      outcome: "removed",
      reason: { code: "no_suitable_table", partySize: 6 },
    },
  ],
};

function build(traceDay = vi.fn().mockResolvedValue(trace), venueId: string | null = "v1") {
  const api = { availability: { traceDay } };
  const tools = createExplainAvailabilityTools(log, api as never, {
    venueId: venueId ?? undefined,
  });
  return {
    traceDay,
    tool: tools.explain_availability!,
    run: (input: Record<string, unknown>) => tools.explain_availability!.execute!(input, toolCtx),
  };
}

describe("explain_availability", () => {
  it("teaches how times are decided, next to the tool that reports them", () => {
    const { description } = build().tool;

    expect(description).toMatch(/stay length/i);
    expect(description).toMatch(/tables are never combined/i);
    expect(description).toMatch(/pacing/i);
    expect(description).toMatch(/booking window/i);
    expect(description).toMatch(/staff phone bookings do not/i);
  });

  it("traces the selected venue for the date and party", async () => {
    const { traceDay, run } = build();

    await run({ date: "2026-12-11", partySize: 6 });

    expect(traceDay).toHaveBeenCalledWith("v1", { date: "2026-12-11", partySize: 6 });
  });

  it("marks each time open or removed, with a plain reason and its code", async () => {
    const { run } = build();

    const result = (await run({ date: "2026-12-11", partySize: 6 })) as {
      times: { time: string; open: boolean; code?: string; why?: string }[];
    };

    expect(result.times[0]).toEqual({ time: "17:00", service: "Dinner", open: true });
    expect(result.times[1]).toMatchObject({ time: "17:30", open: false, code: "pacing" });
    expect(result.times[1]!.why).toMatch(/18 covers.*15 minutes.*limit of 20/i);
    expect(result.times[2]!.why).toMatch(/all 3 tables/i);
    expect(result.times[3]!.why).toMatch(/no single table.*6.*never combined/i);
  });

  it.each([
    [{ code: "booking_paused", channel: "online" }, /online booking is paused for this day/i],
    [{ code: "channel_not_offered", channel: "phone" }, /doesn't take phone bookings/i],
    [
      { code: "closure", ruleId: "r1", targetKind: "venue", from: 0, to: 1440 },
      /a closure covers this time/i,
    ],
    [{ code: "nonexistent_local_time" }, /doesn't exist that day \(daylight saving\)/i],
    [{ code: "before_earliest", earliest: "17:00" }, /earliest bookable time is 17:00/i],
    [
      { code: "after_latest_date", latestLocalDate: "2026-12-20" },
      /last bookable date is 2026-12-20/i,
    ],
    [
      { code: "party_size", partySize: 6, maxPartySize: 4 },
      /party of 6 is over the online limit of 4/i,
    ],
    [
      { code: "party_size", partySize: 2, maxPartySize: 0, minPartySize: 6 },
      /^A party of 2 is too small: this service takes parties of 6 or more\.$/,
    ],
  ])("explains a removed time with reason code %j", async (reason, expected) => {
    const { run } = build(
      vi.fn().mockResolvedValue({
        ...trace,
        times: [
          {
            serviceId: "d",
            serviceName: "Dinner",
            minute: 1020,
            time: "17:00",
            outcome: "removed",
            reason,
          },
        ],
      })
    );

    const result = (await run({ date: "2026-12-11", partySize: 6 })) as {
      times: { code?: string; why?: string }[];
    };

    expect(result.times[0]).toMatchObject({ code: reason.code });
    expect(result.times[0]!.why).toMatch(expected);
  });

  it("lists the day's layers so closures and special hours can be named", async () => {
    const { run } = build();

    const result = (await run({ date: "2026-12-11", partySize: 6 })) as {
      layers: unknown[];
    };

    expect(result.layers).toEqual([
      { kind: "schedule", label: "Regular week", effect: "Dinner 17:00-22:00" },
    ]);
  });

  it("says the view is the online guest's, not staff's", async () => {
    const { run } = build();

    expect(await run({ date: "2026-12-11", partySize: 6 })).toMatchObject({
      note: expect.stringMatching(/online.*check_booking_time/is),
    });
  });

  it("warns that a past date's trace is today's rules, not what was offered", async () => {
    const { run } = build(
      vi.fn().mockResolvedValue({ ...trace, basis: "current_rules_past_date" })
    );

    expect(await run({ date: "2026-12-01", partySize: 2 })).toMatchObject({
      note: expect.stringMatching(/past date/i),
    });
  });

  it("refuses a party larger than the trace allows, without calling the API", async () => {
    const { traceDay, run } = build();

    await expect(run({ date: "2026-12-11", partySize: 21 })).resolves.toMatchObject({
      rejected: true,
    });
    expect(traceDay).not.toHaveBeenCalled();
  });

  it("needs a selected venue", async () => {
    const { traceDay, run } = build(undefined, null);

    expect(await run({ date: "2026-12-11", partySize: 2 })).toMatchObject({
      error: expect.any(String),
    });
    expect(traceDay).not.toHaveBeenCalled();
  });

  it("reports unknown, never closed, when the trace can't be read", async () => {
    const { run } = build(vi.fn().mockRejectedValue(new Error("socket hang up")));

    expect(await run({ date: "2026-12-11", partySize: 2 })).toMatchObject({
      unknown: true,
      error: expect.stringMatching(/do not say .*closed/i),
    });
  });
});
