import { describe, it, expect, vi } from "vitest";
import { createProposalContext } from "./gen-proposal-context.js";

const TABLES = [
  { id: "t1", name: null, tableNumber: "1" },
  { id: "t2", name: "Window", tableNumber: "2" },
];

function makeApi(reservation: Record<string, unknown> | Error = {}) {
  return {
    tables: { list: vi.fn().mockResolvedValue({ data: TABLES }) },
    reservations: {
      get: vi.fn().mockImplementation(async () => {
        if (reservation instanceof Error) throw reservation;
        return reservation;
      }),
    },
  };
}

const RESERVATION = {
  id: "r1",
  venueId: "v1",
  guestName: "Okafor",
  partySize: 4,
  status: "CONFIRMED",
  // 23:30 in Los Angeles on the 5th is already the 6th in UTC.
  startTime: "2026-12-06T07:30:00.000Z",
  endTime: "2026-12-06T09:00:00.000Z",
  tableId: "t2",
  notes: null,
};

function contextFor(api: ReturnType<typeof makeApi>) {
  return createProposalContext(api as never, { venueId: "v1", timeZone: "America/Los_Angeles" });
}

describe("createProposalContext", () => {
  it("offers the venue's tables, by id, for a tableId field", async () => {
    const context = await contextFor(makeApi())("seat_walk_in", { partySize: 2 });
    expect(context?.options?.["tableId"]).toEqual([
      { value: "t1", label: "1" },
      { value: "t2", label: "Window" },
    ]);
  });

  describe("table prefill", () => {
    const fit = (id: string, over: Record<string, unknown> = {}) => ({
      id,
      name: id,
      tableNumber: null,
      capacity: 4,
      minCovers: 1,
      maxCovers: null,
      isActive: true,
      status: "AVAILABLE",
      ...over,
    });

    async function prefill(tool: string, input: Record<string, unknown>, tables: unknown[]) {
      const api = makeApi();
      api.tables.list.mockResolvedValue({ data: tables });
      return (await contextFor(api)(tool, input))?.values?.["tableId"];
    }

    it("pre-picks the smallest free, active table that fits a booking", async () => {
      const tables = [
        fit("big", { capacity: 8 }),
        fit("archived", { capacity: 2, isActive: false }),
        fit("small", { capacity: 2 }),
        fit("mid", { capacity: 4 }),
      ];
      expect(await prefill("create_reservation", { partySize: 2 }, tables)).toBe("small");
    });

    it("pre-picks a seatable table for a walk-in, skipping dirty ones", async () => {
      const tables = [fit("dirty", { capacity: 2, status: "DIRTY" }), fit("ok", { capacity: 4 })];
      expect(await prefill("seat_walk_in", { partySize: 3 }, tables)).toBe("ok");
    });

    it("keeps a table the model already chose", async () => {
      const api = makeApi();
      api.tables.list.mockResolvedValue({ data: [fit("a")] });
      const context = await contextFor(api)("create_reservation", { partySize: 2, tableId: "z" });
      expect(context?.values?.["tableId"]).toBeUndefined();
    });

    it("leaves the table unset when none fits", async () => {
      expect(await prefill("seat_walk_in", { partySize: 9 }, [fit("a")])).toBeUndefined();
    });
  });

  it("offers tables by name or number for update_table_status and resolves the model's reference", async () => {
    const context = await contextFor(makeApi())("update_table_status", {
      table: "window",
      status: "DIRTY",
    });
    expect(context?.options?.["table"]).toEqual([
      { value: "1", label: "1" },
      { value: "Window", label: "Window" },
    ]);
    expect(context?.values?.["table"]).toBe("Window");
  });

  it("labels the booking and prefills its venue-local date and times for a modify", async () => {
    const context = await contextFor(makeApi(RESERVATION))("modify_reservation", {
      reservationId: "r1",
      partySize: 6,
    });
    expect(context?.options?.["reservationId"]).toEqual([
      { value: "r1", label: "Okafor, party of 4, 23:30" },
    ]);
    // Near venue-local midnight the venue's date is the 5th, not UTC's 6th.
    expect(context?.values).toMatchObject({
      date: "2026-12-05",
      startTime: "23:30",
      endTime: "01:00",
      tableId: "t2",
    });
    expect(context?.values).not.toHaveProperty("partySize");
  });

  it("never replaces a value the model proposed", async () => {
    const context = await contextFor(makeApi(RESERVATION))("modify_reservation", {
      reservationId: "r1",
      startTime: "20:00",
    });
    expect(context?.values).not.toHaveProperty("startTime");
  });

  it("gives another venue's booking no label and no prefill", async () => {
    const context = await contextFor(makeApi({ ...RESERVATION, venueId: "v2" }))(
      "cancel_reservation",
      { reservationId: "r1" }
    );
    expect(context?.options?.["reservationId"]).toBeUndefined();
    expect(context?.values).toBeUndefined();
  });

  it("survives a failed lookup: the proposal still shows, unlabelled", async () => {
    const context = await contextFor(makeApi(new Error("down")))("mark_no_show", {
      reservationId: "r1",
    });
    expect(context?.options?.["reservationId"]).toBeUndefined();
  });

  it("has nothing to add for a tool it does not know", async () => {
    expect(await contextFor(makeApi())("close_dates", {})).toBeUndefined();
  });
});
