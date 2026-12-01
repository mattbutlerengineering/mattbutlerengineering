import { describe, it, expect } from "vitest";
import type { WeekChange } from "@mbe/availability";
import type { AvailabilityConfig } from "@mbe/types";
import { describeWeekChanges, sectionIdsOf } from "./gen-agent-week-changes.js";

/**
 * `describeWeekChanges` and `sectionIdsOf` back `list_upcoming_changes` (#9480), but have no
 * dedicated test: the tool-level tests in gen-agent-availability-tools.test.ts never exercise a
 * `seasonalEnds` or `regularHours` row, both of which `weekChanges()` can produce
 * (packages/availability/src/week-changes.ts, assignmentChanges).
 */

function config(dateRules: AvailabilityConfig["dateRules"] = []): AvailabilityConfig {
  return {
    schedules: [
      { id: "winter", name: "Winter Hours", kind: "alternate", isRegular: false },
      { id: "regular", name: "Regular Hours", kind: "regular", isRegular: true },
    ],
    venueServices: [],
    scheduleServices: [],
    assignments: [],
    dateRules,
  };
}

describe("describeWeekChanges", () => {
  it("names a seasonal schedule that ends, by the day regular hours take back over", () => {
    const change: WeekChange = { kind: "seasonalEnds", scheduleId: "winter", date: "2026-12-07" };

    const result = describeWeekChanges([change], config(), new Map());

    expect(result).toEqual([
      { change: "schedule_ends", date: "2026-12-07", schedule: "Winter Hours" },
    ]);
  });

  it("names regular hours resuming", () => {
    const change: WeekChange = { kind: "regularHours", scheduleId: "regular", date: "2026-12-10" };

    const result = describeWeekChanges([change], config(), new Map());

    expect(result).toEqual([
      { change: "regular_hours_resume", date: "2026-12-10", schedule: "Regular Hours" },
    ]);
  });

  it("falls back to the raw id for a schedule no longer in the config", () => {
    const change: WeekChange = { kind: "seasonalEnds", scheduleId: "gone", date: "2026-12-07" };

    const result = describeWeekChanges([change], config(), new Map());

    expect(result).toEqual([{ change: "schedule_ends", date: "2026-12-07", schedule: "gone" }]);
  });
});

describe("sectionIdsOf", () => {
  const closureRule = (id: string, sectionId: string) =>
    ({
      id,
      kind: "closure",
      targetKind: "tables",
      sectionId,
      startsOn: "2026-12-01",
    }) as AvailabilityConfig["dateRules"][number];

  it("dedupes a section named by more than one closure", () => {
    const changes: WeekChange[] = [
      { kind: "closure", ruleId: "c1", dates: ["2026-12-01"] },
      { kind: "closure", ruleId: "c2", dates: ["2026-12-02"] },
    ];
    const cfg = config([closureRule("c1", "sec1"), closureRule("c2", "sec1")]);

    expect(sectionIdsOf(changes, cfg)).toEqual(["sec1"]);
  });

  it("ignores changes that are not closures and closures with no section", () => {
    const changes: WeekChange[] = [
      { kind: "reopen", ruleId: "c1", date: "2026-12-03" },
      { kind: "closure", ruleId: "c2", dates: ["2026-12-04"] },
    ];
    const venueClosure = {
      id: "c2",
      kind: "closure",
      targetKind: "venue",
      startsOn: "2026-12-04",
    } as AvailabilityConfig["dateRules"][number];

    expect(sectionIdsOf(changes, config([venueClosure]))).toEqual([]);
  });
});
