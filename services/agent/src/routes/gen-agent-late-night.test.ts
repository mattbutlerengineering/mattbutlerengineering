import { describe, it, expect, vi, beforeEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import { createAgentTools } from "./gen-agent-tools.js";
import { createProposalContext } from "./gen-proposal-context.js";
import { fakeUpdateWithWarning } from "./update-with-warning.test-helper.js";

const log = { info: vi.fn(), error: vi.fn(), warn: vi.fn() } as unknown as FastifyBaseLogger;
const TZ = "America/New_York";
const toolCtx = { toolCallId: "call-1", messages: [] } as never;

/** Dinner every night, 17:00 to 02:00. */
const LATE_HOURS = {
  venueServices: [{ id: "s1", name: "Dinner", position: 0 }],
  weeklySchedules: [{ id: "w1", name: "Default", isDefault: true }],
  weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    id: `row-${weekday}`,
    weeklyScheduleId: "w1",
    venueServiceId: "s1",
    weekday,
    opensAt: 1020,
    lastSeatingAt: 1500,
    closesAt: 1560,
    seating: { version: 1, interval: 30 },
    bookingTypes: ["online", "phone"],
  })),
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

/** 23:00 to 00:30 on Friday 4 December 2026 in New York. */
const FRIDAY = {
  id: "r1",
  venueId: "v1",
  guestName: "Ana",
  status: "CONFIRMED",
  date: "2026-12-04",
  startTime: "2026-12-05T04:00:00.000Z",
  endTime: "2026-12-05T05:30:00.000Z",
  tableId: "t1",
  partySize: 2,
  notes: null,
};
/** 00:30 on Saturday the 5th: still Friday's service. */
const AFTER_MIDNIGHT = {
  ...FRIDAY,
  startTime: "2026-12-05T05:30:00.000Z",
  endTime: "2026-12-05T07:00:00.000Z",
};

describe("bookings after midnight belong to the night that opened (#14595)", () => {
  const api = {
    availability: { getConfigV2: vi.fn() },
    tables: { list: vi.fn() },
    reservations: {
      get: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateWithWarning: fakeUpdateWithWarning(),
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    api.availability.getConfigV2.mockResolvedValue({ version: 1, config: LATE_HOURS });
    api.tables.list.mockResolvedValue({ data: [] });
    api.reservations.create.mockResolvedValue({ id: "r9" });
    api.reservations.update.mockResolvedValue({ id: "r1" });
  });

  /** Runs `toolName` as staff confirmed it: with the values the card filled in. */
  async function confirm(toolName: string, proposed: Record<string, unknown>) {
    const context = await createProposalContext(api as never, { venueId: "v1", timeZone: TZ })(
      toolName,
      proposed
    );
    const input = { ...proposed, ...context?.values };
    const tools = createAgentTools(log, api as never, {
      venueId: "v1",
      timeZone: TZ,
      confirmedAction: { actionId: "call-1", toolName, toolInput: input },
    });
    const result = await tools[toolName]!.execute!(input as never, toolCtx);
    return { input, result };
  }

  const booking = {
    guestName: "Ana",
    date: "2026-12-05",
    startTime: "00:30",
    endTime: "01:30",
    partySize: 2,
    tableId: "t1",
  };

  it("books 00:30 on Saturday into Friday's service", async () => {
    await confirm("create_reservation", booking);

    expect(api.reservations.create).toHaveBeenCalledWith(
      expect.objectContaining({ date: "2026-12-04", startTime: "2026-12-05T05:30:00.000Z" })
    );
  });

  it("books with the date as given when the hours can't be read", async () => {
    api.availability.getConfigV2.mockRejectedValue(new Error("down"));

    await confirm("create_reservation", booking);

    expect(api.reservations.create).toHaveBeenCalledWith(
      expect.objectContaining({ date: "2026-12-05" })
    );
  });

  it("moves a Friday booking to 00:30 the same night, and the card says Saturday", async () => {
    api.reservations.get.mockResolvedValue(FRIDAY);

    const { input } = await confirm("modify_reservation", {
      reservationId: "r1",
      startTime: "00:30",
    });

    expect(input).toMatchObject({ date: "2026-12-05", startTime: "00:30", endTime: "02:00" });
    expect(api.reservations.update).toHaveBeenCalledWith("r1", {
      startTime: "2026-12-05T05:30:00.000Z",
      endTime: "2026-12-05T07:00:00.000Z",
    });
  });

  it("moves a booking after midnight back to 21:00 the same night", async () => {
    api.reservations.get.mockResolvedValue(AFTER_MIDNIGHT);

    const { input } = await confirm("modify_reservation", {
      reservationId: "r1",
      startTime: "21:00",
    });

    expect(input).toMatchObject({ date: "2026-12-04" });
    expect(api.reservations.update).toHaveBeenCalledWith("r1", {
      startTime: "2026-12-05T02:00:00.000Z",
      endTime: "2026-12-05T03:30:00.000Z",
    });
  });

  // lookup_reservation shows the service day, so the model often sends it back unchanged.
  it.each([
    ["a new time after midnight", FRIDAY, { startTime: "00:30" }, "2026-12-05"],
    ["a new time later that night", AFTER_MIDNIGHT, { startTime: "01:00" }, "2026-12-05"],
    ["a new time before midnight", AFTER_MIDNIGHT, { startTime: "21:00" }, "2026-12-04"],
    ["a bigger party", AFTER_MIDNIGHT, { partySize: 4 }, "2026-12-05"],
  ])(
    "keeps the night when the booking's own date comes with %s",
    async (_n, row, change, shown) => {
      api.reservations.get.mockResolvedValue(row);

      const { input } = await confirm("modify_reservation", {
        reservationId: "r1",
        date: "2026-12-04",
        ...change,
      });

      expect(input).toMatchObject({ date: shown });
      const [, sent] = api.reservations.update.mock.calls[0]!;
      expect(sent).not.toHaveProperty("date");
      if ("partySize" in change) expect(sent).toEqual({ partySize: 4 });
    }
  );

  it("keeps the night when the date is sent back and the card's date isn't used", async () => {
    api.reservations.get.mockResolvedValue(FRIDAY);
    const input = { reservationId: "r1", date: "2026-12-04", startTime: "00:30" };
    const tools = createAgentTools(log, api as never, {
      venueId: "v1",
      timeZone: TZ,
      confirmedAction: { actionId: "call-1", toolName: "modify_reservation", toolInput: input },
    });

    await tools["modify_reservation"]!.execute!(input as never, toolCtx);

    expect(api.reservations.update).toHaveBeenCalledWith("r1", {
      startTime: "2026-12-05T05:30:00.000Z",
      endTime: "2026-12-05T07:00:00.000Z",
    });
  });

  it("sends the service day that owns the time on a move to another date", async () => {
    api.reservations.get.mockResolvedValue(AFTER_MIDNIGHT);

    await confirm("modify_reservation", { reservationId: "r1", date: "2026-12-12" });

    expect(api.reservations.update).toHaveBeenCalledWith(
      "r1",
      expect.objectContaining({ date: "2026-12-11", startTime: "2026-12-12T05:30:00.000Z" })
    );
  });
});
