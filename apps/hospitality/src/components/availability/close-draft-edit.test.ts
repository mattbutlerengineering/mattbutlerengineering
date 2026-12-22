import { describe, expect, it } from "vitest";
import type { AvailabilityBlock } from "@mbe/types";
import { buildCloseBlock, closureForm, editAlongside, isEditableClosure } from "./close-draft.js";

const TODAY = "2026-12-01";
const block = (patch: Partial<AvailabilityBlock> = {}): AvailabilityBlock =>
  ({
    id: "c1",
    targetKind: "venue",
    startsOn: "2026-12-24",
    endsOn: "2026-12-26",
    repeatWeekdays: [],
    excludedDates: [],
    source: "manual",
    ...patch,
  }) as AvailabilityBlock;

describe("isEditableClosure (#7984)", () => {
  it.each([
    ["a range", block()],
    ["one date", block({ endsOn: "2026-12-24" })],
    [
      "an open-ended pause of some channels",
      block({ targetKind: "channel", channels: ["online"], endsOn: null }),
    ],
    [
      "one service from a set time",
      block({
        targetKind: "service",
        venueServiceId: "vs-dinner",
        window: { version: 1, from: 1320, to: 2880 },
      }),
    ],
  ])("offers %s", (_name, b) => {
    expect(isEditableClosure(b)).toBe(true);
  });

  it.each([
    ["a repeating block", block({ repeatWeekdays: [1] })],
    ["a block of specific tables", block({ targetKind: "table", tableIds: ["t1"] })],
    ["a block ending before the day does", block({ window: { version: 1, from: 1320, to: 1500 } })],
  ])("does not offer %s", (_name, b) => {
    expect(isEditableClosure(b)).toBe(false);
  });
});

describe("closureForm (#7984)", () => {
  it.each([
    ["a range", block(), { kind: "range", from: "2026-12-24", to: "2026-12-26" }],
    ["one date", block({ endsOn: "2026-12-24" }), { kind: "date", date: "2026-12-24" }],
    ["no end", block({ endsOn: null }), { kind: "until-reopen", from: "2026-12-24" }],
  ])("reads %s back as When", (_name, b, when) => {
    expect(closureForm(b).when).toEqual(when);
  });

  it("reads what, the start time and both notes back, so an untouched form rebuilds the block", () => {
    const b = block({
      targetKind: "service",
      venueServiceId: "vs-dinner",
      window: { version: 1, from: 1320, to: 2880 },
      staffNote: "Private event",
      guestMessage: "Closed for the holidays",
    });
    const form = closureForm(b);

    expect(form).toMatchObject({
      what: { kind: "service", serviceId: "vs-dinner" },
      fromMinute: 1320,
      staffNote: "Private event",
      guestMessage: "Closed for the holidays",
    });
    expect(buildCloseBlock(form, "c1", TODAY)).toMatchObject({
      targetKind: "service",
      venueServiceId: "vs-dinner",
      startsOn: "2026-12-24",
      endsOn: "2026-12-26",
      window: { from: 1320, to: 2880 },
      staffNote: "Private event",
      guestMessage: "Closed for the holidays",
    });
  });
});

describe("editAlongside (#7984)", () => {
  it("removes the saved block and names the row as it was read", () => {
    const b = block();
    expect(editAlongside(b)).toEqual({
      upsertExceptions: [],
      removeExceptions: [],
      upsertBlocks: [],
      removeBlocks: ["c1"],
      replaces: { kind: "block", block: b },
    });
  });
});
