import { describe, expect, it } from "vitest";
import { buildLegacyConfig } from "./legacy-migration.js";
import { normalizeLegacyHours } from "./legacy-hours.js";
import { projectLegacyOperatingHoursV2 } from "./legacy-projection-v2.js";

function makeIds() {
  let n = 0;
  return () => `id-${++n}`;
}

describe("buildLegacyConfig (V2 output)", () => {
  it("emits WeeklySchedule, per-weekday WeeklyScheduleService rows and DateExceptions", () => {
    const parsed = normalizeLegacyHours({
      monday: { open: "17:00", close: "22:00" },
      tuesday: { open: "17:00", close: "22:00" },
      wednesday: { open: "17:00", close: "22:00" },
      thursday: { open: "17:00", close: "22:00" },
      friday: { open: "17:00", close: "23:00" },
      saturday: { open: "12:00", close: "23:00" },
      sunday: { open: "00:00", close: "00:00", closed: true },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const result = buildLegacyConfig({
      hours: parsed.hours,
      today: "2026-12-01",
      newId: makeIds(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.config.weeklySchedules).toHaveLength(1);
    expect(result.config.weeklySchedules[0]?.isDefault).toBe(true);
    expect(result.config.weeklyScheduleServices).toHaveLength(6);
    expect(result.config.dateExceptions).toEqual([]);

    const projected = projectLegacyOperatingHoursV2(result.config);
    expect(projected.monday).toEqual({ open: "17:00", close: "22:00" });
    expect(projected.sunday.closed).toBe(true);
  });

  it("coerces out-of-range settings in lenient mode and drops past overrides", () => {
    const parsed = normalizeLegacyHours({
      version: 2,
      weekly: {
        monday: [{ open: "17:00", close: "22:00" }],
      },
      overrides: [
        { date: "2026-11-01", windows: [] },
        { date: "2026-12-25", windows: [] },
      ],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const result = buildLegacyConfig({
      hours: parsed.hours,
      slotIntervalMinutes: 0,
      lastSeatingBuffer: -10,
      today: "2026-12-01",
      newId: makeIds(),
      lenient: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.notes.skippedPastOverrides).toBe(1);
    expect(result.notes.migratedOverrides).toBe(1);
    expect(result.config.dateExceptions[0]?.kind).toBe("closed");
    expect(result.config.dateExceptions[0]?.startsOn).toBe("2026-12-25");
    expect(result.notes.coercions?.length).toBeGreaterThan(0);
  });
});
