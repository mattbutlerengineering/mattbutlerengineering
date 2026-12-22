import { describe, expect, it } from "vitest";
import { GUEST_MESSAGE_MAX_LENGTH } from "@mbe/types";
import { closuresRow } from "./hub/hub-closures.js";
import {
  pauseOnlineBlock,
  pauseOnlineProblem,
  pauseUntilMax,
  type PauseDraft,
} from "./pause-online-draft.js";
import { fixtureConfigV2 } from "./test-fixture-v2.js";

const TODAY = "2026-12-01";
const draft = (over: Partial<PauseDraft> = {}): PauseDraft => ({
  choice: "tonight",
  until: "",
  guestMessage: "",
  ...over,
});
const block = (over: Partial<PauseDraft> = {}) => pauseOnlineBlock(draft(over), "id-1", TODAY);

describe("pauseOnlineBlock", () => {
  it("Tonight is an online-only channel block of the service date alone, all day", () => {
    expect(block()).toEqual({
      id: "id-1",
      targetKind: "channel",
      channels: ["online"],
      startsOn: TODAY,
      endsOn: TODAY,
      repeatWeekdays: [],
      excludedDates: [],
      window: null,
      source: "pause",
    });
  });

  it("marks every choice as made by the Pause dialog", () => {
    expect(block({ choice: "untilResume" })).toMatchObject({ source: "pause" });
    expect(block({ choice: "untilDate", until: "2026-12-05" })).toMatchObject({ source: "pause" });
  });

  it("Until I resume has no end", () => {
    expect(block({ choice: "untilResume" })).toMatchObject({ startsOn: TODAY, endsOn: null });
  });

  it("Until a date runs from today through that date", () => {
    expect(block({ choice: "untilDate", until: "2026-12-05" })).toMatchObject({
      startsOn: TODAY,
      endsOn: "2026-12-05",
    });
  });

  it("Until a date builds nothing with no date, or a date before today", () => {
    expect(block({ choice: "untilDate" })).toBeNull();
    expect(block({ choice: "untilDate", until: "2026-11-30" })).toBeNull();
  });

  it("ignores a date left over from another choice", () => {
    expect(block({ choice: "tonight", until: "2026-12-05" })).toMatchObject({ endsOn: TODAY });
  });

  it("carries the guest message, trimmed, and leaves an empty one out", () => {
    expect(block({ guestMessage: "  Back soon  " })).toMatchObject({ guestMessage: "Back soon" });
    expect(block({ guestMessage: "   " })).not.toHaveProperty("guestMessage");
  });

  it("never repeats, so it is the pause hub row 4 names, with the end the choice gave it", () => {
    const pauseOf = (over: Partial<PauseDraft>) =>
      closuresRow({
        config: fixtureConfigV2({ availabilityBlocks: [block(over)!] }),
        sectionNames: new Map(),
        timezone: "America/Los_Angeles",
        today: TODAY,
        nowMinute: 12 * 60,
      }).pause;
    expect(pauseOf({})).toMatchObject({ source: "closure", inForce: true, endsOn: TODAY });
    expect(pauseOf({ choice: "untilResume" })).toMatchObject({ source: "closure", endsOn: null });
    expect(pauseOf({ choice: "untilDate", until: "2026-12-05" })).toMatchObject({
      source: "closure",
      endsOn: "2026-12-05",
    });
  });
});

describe("pauseOnlineProblem", () => {
  it("is nothing for Tonight and Until I resume", () => {
    expect(pauseOnlineProblem(draft(), TODAY)).toBeNull();
    expect(pauseOnlineProblem(draft({ choice: "untilResume" }), TODAY)).toBeNull();
  });

  it("asks for the date of Until a date", () => {
    expect(pauseOnlineProblem(draft({ choice: "untilDate" }), TODAY)).toBe("until");
    expect(
      pauseOnlineProblem(draft({ choice: "untilDate", until: "2026-12-05" }), TODAY)
    ).toBeNull();
  });

  it("refuses a guest message over the limit", () => {
    const guestMessage = "x".repeat(GUEST_MESSAGE_MAX_LENGTH + 1);
    expect(pauseOnlineProblem(draft({ guestMessage }), TODAY)).toBe("guestMessage");
  });

  it("allows an end up to 366 days out and no further", () => {
    expect(pauseUntilMax(TODAY)).toBe("2027-12-02");
    const until = (date: string) =>
      pauseOnlineProblem(draft({ choice: "untilDate", until: date }), TODAY);
    expect(until("2027-12-02")).toBeNull();
    expect(until("2027-12-03")).toBe("until");
    expect(
      pauseOnlineBlock(draft({ choice: "untilDate", until: "2027-12-03" }), "id", TODAY)
    ).toBeNull();
  });
});
