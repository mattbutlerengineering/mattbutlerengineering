import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AvailabilityBlock, Table } from "@mbe/types";
import { DINNER_CONFIG, DINNER_TZ } from "../utils/dinner-config.fixture.js";
import { usePausedTableIds } from "./usePausedTableIds.js";

vi.mock("./useVenueFormat.js", () => ({ useVenueFormat: () => ({ timeZone: DINNER_TZ }) }));

const TABLES = [{ id: "t1" }, { id: "t2" }] as Table[];
/** Table t1, from 7 PM to 1 AM on the service day of 2026-10-23. */
const BLOCK: AvailabilityBlock = {
  id: "r1",
  targetKind: "table",
  tableIds: ["t1"],
  startsOn: "2026-10-23",
  endsOn: "2026-10-23",
  repeatWeekdays: [],
  excludedDates: [],
  window: { version: 1, from: 1140, to: 1500 },
  source: "tonight",
};
const TONIGHT = {
  config: { ...DINNER_CONFIG, availabilityBlocks: [BLOCK] },
  serviceDate: "2026-10-23",
};

const pausedAt = (now: string, tonight: Parameters<typeof usePausedTableIds>[0] = TONIGHT) =>
  [...renderHook(() => usePausedTableIds(tonight, TABLES, new Date(now))).result.current].sort();

describe("usePausedTableIds", () => {
  it.each([
    ["just before the block starts", "2026-10-23T18:59:00-07:00", []],
    ["as it starts", "2026-10-23T19:00:00-07:00", ["t1"]],
    ["after midnight, still tonight's service", "2026-10-24T00:30:00-07:00", ["t1"]],
    ["once it ends", "2026-10-24T01:00:00-07:00", []],
  ])("follows the venue's clock: %s", (_name, now, expected) => {
    expect(pausedAt(now)).toEqual(expected);
  });

  it("is empty until the venue's config has loaded", () => {
    const now = "2026-10-23T20:00:00-07:00";
    expect(pausedAt(now, { config: null, serviceDate: "2026-10-23" })).toEqual([]);
    expect(pausedAt(now, { ...TONIGHT, serviceDate: null })).toEqual([]);
  });
});
