import { describe, it, expect, vi } from "vitest";
import type { Table } from "@mbe/types";
import { defaultT } from "../../i18n/default-t.js";
import {
  createEditReservationChatAdapter,
  type EditReservationBindings,
} from "./edit-reservation-chat-adapter.js";

const TABLES = [
  { id: "t2", name: "Two top", capacity: 2, minCovers: 1, maxCovers: 2, isActive: true },
  { id: "t6", name: "Round 6", capacity: 6, minCovers: 2, maxCovers: 6, isActive: true },
  { id: "t4off", name: "Closed 4", capacity: 4, minCovers: 1, maxCovers: 4, isActive: false },
] as Table[];

const DRAFT = {
  startTime: "19:00",
  endTime: "20:30",
  partySize: "4",
  tableId: "t6",
  notes: "",
  occasion: "none",
  seatingPreference: "no_preference",
};

function setup(draft: Record<string, string> = DRAFT) {
  const order: string[] = [];
  const bindings: EditReservationBindings = {
    tables: TABLES,
    draft,
    t: defaultT,
    formatLocalTime: (hhmm) => hhmm,
    isEndNextDay: () => false,
    endFor: () => undefined,
    setFormValue: vi.fn((name: string) => void order.push(`value:${name}`)),
    setTableId: vi.fn((id: string) => void order.push(`table:${id}`)),
    setOccasion: vi.fn(),
    setSeatingPreference: vi.fn(),
  };
  return { adapter: createEditReservationChatAdapter(bindings), bindings, order };
}

const patch = (data: Record<string, string>) => ({ form: "editReservation" as const, data });

describe("createEditReservationChatAdapter", () => {
  it("reads its draft as flat strings", () => {
    expect(setup().adapter.draftOf()).toEqual(DRAFT);
    expect(setup().adapter.form).toBe("editReservation");
  });

  it("applies a valid patch", async () => {
    const { adapter } = setup();
    const data = {
      startTime: "20:00",
      endTime: "21:30",
      notes: "Nut allergy",
      occasion: "birthday",
    };
    expect(await adapter.validate(patch(data), { draft: DRAFT })).toEqual({
      kind: "applied",
      data,
    });
  });

  it("rejects an end before the start with the form's own message and the plain-words line", async () => {
    const { adapter } = setup();
    const out = await adapter.validate(patch({ endTime: "18:00" }), { draft: DRAFT });
    expect(out.kind).toBe("rejected");
    const message = out.kind === "rejected" ? out.errors.endTime : "";
    expect(message).toContain(defaultT("timeline.edit.endAfterStart"));
    expect(message).toContain("18:00 is not after the 19:00 start; nothing was changed");
  });

  it("rejects an end equal to the start", async () => {
    const { adapter } = setup();
    const out = await adapter.validate(patch({ endTime: "19:00" }), { draft: DRAFT });
    expect(out.kind).toBe("rejected");
  });

  it("re-checks the end already in the form when the patch moves the start past it", async () => {
    const { adapter } = setup();
    const out = await adapter.validate(patch({ startTime: "21:00" }), { draft: DRAFT });
    expect(out).toMatchObject({ kind: "rejected", errors: { startTime: expect.any(String) } });
  });

  it("checks the patch against the draft it lands on, not the bindings' older one", async () => {
    // The staff member moved the start to 20:00 by hand after the bindings were built.
    const { adapter } = setup();
    const handEdited = { ...DRAFT, startTime: "20:00", endTime: "21:00" };
    const out = await adapter.validate(patch({ endTime: "20:30" }), { draft: handEdited });
    expect(out).toEqual({ kind: "applied", data: { endTime: "20:30" } });
  });

  it.each(["0", "2.5", "abc"])(
    "rejects a party size of %s with the form's own message",
    async (v) => {
      const { adapter } = setup();
      const out = await adapter.validate(patch({ partySize: v }), { draft: DRAFT });
      expect(out).toMatchObject({
        kind: "rejected",
        errors: { partySize: defaultT("timeline.edit.partySizePositive") },
      });
    }
  );

  it("re-checks the table already in the form when the party grows past it", async () => {
    const { adapter } = setup();
    const out = await adapter.validate(patch({ partySize: "8" }), { draft: DRAFT });
    expect(out).toMatchObject({ kind: "rejected", errors: { partySize: expect.any(String) } });
  });

  it("fails closed when the table in the form is not one it knows", async () => {
    const { adapter } = setup();
    const draft = { ...DRAFT, tableId: "gone" };
    const out = await adapter.validate(patch({ partySize: "3" }), { draft });
    expect(out.kind).toBe("rejected");
  });

  it("accepts a party and a table patched together when they fit", async () => {
    const { adapter } = setup();
    const out = await adapter.validate(patch({ partySize: "2", tableId: "t2" }), { draft: DRAFT });
    expect(out.kind).toBe("applied");
  });

  it("rejects an inactive table, an unknown table and values that are not options", async () => {
    const { adapter } = setup();
    const bad: Record<string, string>[] = [
      { tableId: "t4off" },
      { tableId: "nope" },
      { occasion: "wedding" },
      { seatingPreference: "roof" },
      { startTime: "7pm" },
      { notes: "x".repeat(501) },
    ];
    for (const data of bad) {
      expect((await adapter.validate(patch(data), { draft: DRAFT })).kind).toBe("rejected");
    }
  });

  it("leaves a note too long for the chat to read whole to the staff member (#14611)", async () => {
    const draft = { ...DRAFT, notes: "x".repeat(501) };
    const { adapter } = setup(draft);
    const notes = await adapter.validate(patch({ notes: "Birthday" }), { draft });
    expect(notes).toEqual({
      kind: "rejected",
      errors: { notes: "Notes can be at most 500 characters." },
    });
    const party = await adapter.validate(patch({ partySize: "2" }), { draft });
    expect(party.kind).toBe("applied");
  });

  it("commits through the form's own setters", () => {
    const { adapter, bindings, order } = setup();
    adapter.commit({
      startTime: "20:00",
      endTime: "21:30",
      partySize: "2",
      tableId: "t2",
      notes: "Nut allergy",
      occasion: "birthday",
      seatingPreference: "booth",
    });
    expect(order).toEqual([
      "value:startTime",
      "value:endTime",
      "value:partySize",
      "value:notes",
      "table:t2",
    ]);
    expect(bindings.setOccasion).toHaveBeenCalledWith("birthday");
    expect(bindings.setSeatingPreference).toHaveBeenCalledWith("booth");
  });
});
