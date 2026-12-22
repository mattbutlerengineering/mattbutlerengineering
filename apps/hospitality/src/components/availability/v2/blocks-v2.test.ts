import { describe, expect, it } from "vitest";
import type { AvailabilityBlock } from "@mbe/types";
import { findActiveOnlinePauseBlock } from "./blocks-v2.js";

function makeBlock(overrides: Partial<AvailabilityBlock> = {}): AvailabilityBlock {
  return {
    id: "block-1",
    targetKind: "channel",
    channels: ["online"],
    startsOn: "2026-12-22",
    endsOn: null,
    repeatWeekdays: [],
    excludedDates: [],
    window: null,
    source: "pause",
    ...overrides,
  } as AvailabilityBlock;
}

describe("findActiveOnlinePauseBlock", () => {
  it("matches an active online-only whole-day pause block", () => {
    const pause = makeBlock();
    expect(findActiveOnlinePauseBlock([pause], "2026-12-22")).toBe(pause);
  });

  it("ignores multi-channel blocks that include online", () => {
    const multi = makeBlock({
      source: "manual",
      endsOn: "2026-12-30",
      channels: ["online", "phone"],
    });
    expect(findActiveOnlinePauseBlock([multi], "2026-12-22")).toBeNull();
  });

  it("ignores repeating maintenance blocks even when online-only", () => {
    const repeating = makeBlock({
      source: "manual",
      endsOn: "2027-01-31",
      repeatWeekdays: [2],
    });
    expect(findActiveOnlinePauseBlock([repeating], "2026-12-22")).toBeNull();
  });

  it("ignores edited pause blocks that have repeatWeekdays or an end date", () => {
    const edited = makeBlock({
      source: "pause",
      endsOn: null,
      repeatWeekdays: [1],
    });
    expect(findActiveOnlinePauseBlock([edited], "2026-12-22")).toBeNull();
  });
});
