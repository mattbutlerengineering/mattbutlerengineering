import { describe, it, expect, vi } from "vitest";
import type { Guest, Table } from "@mbe/types";
import { defaultT } from "../../i18n/default-t.js";
import {
  createNewReservationChatAdapter,
  type NewReservationBindings,
} from "./new-reservation-chat-adapter.js";

const TABLES = [
  { id: "t2", name: "Two top", capacity: 2, minCovers: 1, maxCovers: null, isActive: true },
  { id: "t4", name: "Window 4", capacity: 4, minCovers: 1, maxCovers: 5, isActive: true },
  { id: "t6", name: "Round 6", capacity: 6, minCovers: 1, maxCovers: null, isActive: true },
  { id: "kept", name: "Kept 4", capacity: 4, minCovers: 3, maxCovers: 4, isActive: true },
] as Table[];

const ANA = {
  id: "g-ana",
  name: "Ana Garcia",
  email: "ana@example.com",
  phone: "5550142",
} as Guest;

// 7:00 and 7:30 pm in Los Angeles on 2026-12-06 (a Sunday).
const SLOTS = [
  { time: "2026-12-07T03:00:00.000Z", available: true },
  { time: "2026-12-07T03:30:00.000Z", available: true },
  { time: "2026-12-07T04:00:00.000Z", available: false },
];

const DRAFT = {
  guestId: "",
  guestName: "",
  guestEmail: "",
  guestPhone: "",
  partySize: "2",
  date: "2026-12-06",
  startTime: "",
  tableId: "t2",
  occasion: "none",
  seatingPreference: "no_preference",
};

function setup(overrides: Partial<NewReservationBindings> = {}) {
  const order: string[] = [];
  const bindings: NewReservationBindings = {
    venueId: "venue-1",
    timeZone: "America/Los_Angeles",
    tables: TABLES,
    draft: DRAFT,
    api: {
      availability: { getTimeSlots: vi.fn(async () => SLOTS) },
      guests: { get: vi.fn(async () => ANA) },
    } as unknown as NewReservationBindings["api"],
    guestCache: new Map(),
    t: defaultT,
    formatCalendarDate: (day) =>
      new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(
        new Date(`${day}T12:00:00Z`)
      ),
    formatLocalTime: (hhmm) => hhmm,
    setFormValue: vi.fn((name: string) => void order.push(`value:${name}`)),
    handlePartySizeChange: vi.fn((n: number) => void order.push(`party:${n}`)),
    setTableId: vi.fn((id: string) => void order.push(`table:${id}`)),
    setOccasion: vi.fn(),
    setSeatingPreference: vi.fn(),
    handlePick: vi.fn((g: Guest) => void order.push(`pick:${g.id}`)),
    ...overrides,
  };
  return { adapter: createNewReservationChatAdapter(bindings), bindings, order };
}

const patch = (data: Record<string, string>) => ({ form: "newReservation" as const, data });

describe("createNewReservationChatAdapter", () => {
  it("reads its draft as flat strings, with the picked guest's id", () => {
    const { adapter } = setup();
    expect(adapter.form).toBe("newReservation");
    expect(adapter.draftOf()).toEqual(DRAFT);
  });

  it("applies a time that is an open slot", async () => {
    const { adapter, bindings } = setup();
    const out = await adapter.validate(patch({ startTime: "19:30" }), { draft: DRAFT });
    expect(out).toEqual({ kind: "applied", data: { startTime: "19:30" } });
    expect(bindings.api.availability.getTimeSlots).toHaveBeenCalledWith({
      venueId: "venue-1",
      date: "2026-12-06",
      partySize: 2,
    });
  });

  it("looks the slots up for the patched date and party, not the stale draft", async () => {
    const { adapter, bindings } = setup();
    await adapter.validate(patch({ startTime: "19:30", partySize: "6", date: "2026-12-07" }), {
      draft: DRAFT,
    });
    expect(bindings.api.availability.getTimeSlots).toHaveBeenCalledWith({
      venueId: "venue-1",
      date: "2026-12-07",
      partySize: 6,
    });
  });

  it("rejects a time that is not an open slot, listing the open times", async () => {
    const { adapter } = setup();
    const out = await adapter.validate(patch({ startTime: "03:00" }), { draft: DRAFT });
    expect(out).toEqual({
      kind: "rejected",
      errors: { startTime: "No open slot at 03:00. Open times Sunday: 19:00, 19:30." },
    });
  });

  it("fills no time and says so when the slot lookup fails", async () => {
    const { adapter } = setup({
      api: {
        availability: {
          getTimeSlots: vi.fn(async () => {
            throw new Error("down");
          }),
        },
        guests: { get: vi.fn() },
      } as unknown as NewReservationBindings["api"],
    });
    const out = await adapter.validate(patch({ startTime: "19:00", partySize: "4" }), {
      draft: DRAFT,
    });
    expect(out).toEqual({
      kind: "rejected",
      errors: { startTime: "Could not check open times, so I left the time empty." },
    });
  });

  it("does not look slots up when the patch sets no time", async () => {
    const { adapter, bindings } = setup();
    const out = await adapter.validate(patch({ partySize: "4" }), { draft: DRAFT });
    expect(out.kind).toBe("applied");
    expect(bindings.api.availability.getTimeSlots).not.toHaveBeenCalled();
  });

  it("rejects a date that does not exist on the calendar", async () => {
    const { adapter } = setup();
    for (const date of ["2026-02-31", "2026-13-45", "2026-00-10"]) {
      const out = await adapter.validate(patch({ date }), { draft: DRAFT });
      expect(out.kind).toBe("rejected");
      if (out.kind === "rejected") expect(Object.keys(out.errors)).toEqual(["date"]);
    }
  });

  it("re-checks a time already in the form when the patch changes only the party size", async () => {
    const draft = { ...DRAFT, startTime: "19:30" };
    const { adapter, bindings } = setup({
      draft,
      api: {
        availability: {
          getTimeSlots: vi.fn(async () => [{ time: "2026-12-07T03:00:00.000Z", available: true }]),
        },
        guests: { get: vi.fn(async () => ANA) },
      } as unknown as NewReservationBindings["api"],
    });
    const out = await adapter.validate(patch({ partySize: "8" }), { draft });
    expect(bindings.api.availability.getTimeSlots).toHaveBeenCalledWith({
      venueId: "venue-1",
      date: "2026-12-06",
      partySize: 8,
    });
    expect(out.kind).toBe("rejected");
    if (out.kind === "rejected") expect(Object.keys(out.errors)).toEqual(["startTime"]);
  });

  it("re-checks a time already in the form when the patch changes only the date", async () => {
    const draft = { ...DRAFT, startTime: "19:30" };
    const { adapter, bindings } = setup({ draft });
    const out = await adapter.validate(patch({ date: "2026-12-08" }), { draft });
    expect(bindings.api.availability.getTimeSlots).toHaveBeenCalledWith({
      venueId: "venue-1",
      date: "2026-12-08",
      partySize: 2,
    });
    expect(out.kind).toBe("applied");
  });

  it("applies a party-size change when the time already in the form is still open", async () => {
    const draft = { ...DRAFT, startTime: "19:30" };
    const { adapter } = setup({ draft });
    const out = await adapter.validate(patch({ partySize: "4" }), { draft });
    expect(out.kind).toBe("applied");
  });

  it("applies a party size larger than the dialog's preset buttons (#11031-party-size)", async () => {
    const { adapter } = setup();
    const out = await adapter.validate(patch({ partySize: "12" }), { draft: DRAFT });
    expect(out.kind).toBe("applied");
  });

  it("rejects a guest the API cannot return", async () => {
    const { adapter } = setup({
      api: {
        availability: { getTimeSlots: vi.fn() },
        guests: {
          get: vi.fn(async () => {
            throw new Error("404");
          }),
        },
      } as unknown as NewReservationBindings["api"],
    });
    const out = await adapter.validate(patch({ guestId: "g-ana" }), { draft: DRAFT });
    expect(out).toEqual({
      kind: "rejected",
      errors: { guestId: "Could not find that guest, so I left them out." },
    });
  });

  it.each([
    ["a party of 0", { partySize: "0" }, "partySize"],
    ["a malformed date", { date: "tomorrow" }, "date"],
    ["a malformed time", { startTime: "7pm" }, "startTime"],
    ["a table too small for the party", { partySize: "6", tableId: "t2" }, "tableId"],
    ["a table kept for a larger party", { partySize: "2", tableId: "kept" }, "tableId"],
    ["an unknown table", { tableId: "nope" }, "tableId"],
    ["an unknown occasion", { occasion: "wedding" }, "occasion"],
    ["an invalid email", { guestEmail: "not-an-email" }, "guestEmail"],
  ])("rejects %s against the form's own rules", async (_name, data, field) => {
    const { adapter } = setup();
    const out = await adapter.validate(patch(data), { draft: DRAFT });
    expect(out.kind).toBe("rejected");
    expect(Object.keys((out as { errors: object }).errors)).toContain(field);
  });

  it("commits party size first, then an explicit table, so the table beats the automatic pick", async () => {
    const { adapter, order } = setup();
    adapter.commit({ tableId: "t4", partySize: "4" });
    expect(order).toEqual(["party:4", "table:t4"]);
  });

  it("writes the form's own fields through setValue and the rest through their setters", () => {
    const { adapter, bindings } = setup();
    adapter.commit({
      date: "2026-12-07",
      startTime: "19:30",
      guestName: "Garcia",
      occasion: "birthday",
      seatingPreference: "window",
    });
    expect(bindings.setFormValue).toHaveBeenCalledWith("date", "2026-12-07");
    expect(bindings.setFormValue).toHaveBeenCalledWith("startTime", "19:30");
    expect(bindings.setFormValue).toHaveBeenCalledWith("guestName", "Garcia");
    expect(bindings.setOccasion).toHaveBeenCalledWith("birthday");
    expect(bindings.setSeatingPreference).toHaveBeenCalledWith("window");
  });

  it("commits a validated guest through the dialog's own pick, so contact fields prefill", async () => {
    const { adapter, bindings } = setup();
    const out = await adapter.validate(patch({ guestId: "g-ana" }), { draft: DRAFT });
    expect(out.kind).toBe("applied");
    adapter.commit({ guestId: "g-ana" });
    expect(bindings.handlePick).toHaveBeenCalledWith(ANA);
  });

  it("commits a guest id that was never validated as nothing", () => {
    const { adapter, bindings } = setup();
    adapter.commit({ guestId: "g-unknown" });
    expect(bindings.handlePick).not.toHaveBeenCalled();
  });
});
