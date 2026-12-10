import type { AvailabilityConfig } from "@mbe/types";
import { fixtureConfig } from "./resolved-day-fixtures.js";

/** A regular week open daily: Dinner every day, Brunch (on days of its own) at weekends. */
export function weekendBrunchConfig(): AvailabilityConfig {
  const base = fixtureConfig();
  return {
    ...base,
    venueServices: base.venueServices.map((s) =>
      s.id === "vs-lunch" ? { ...s, name: "Brunch" } : s
    ),
    scheduleServices: base.scheduleServices.map((s) =>
      s.venueServiceId === "vs-lunch" ? { ...s, weekdays: [0, 6] } : s
    ),
    assignments: base.assignments.map((a) => ({ ...a, weekdays: [0, 1, 2, 3, 4, 5, 6] })),
  };
}

interface SavedRow {
  readonly venueServiceId: string;
  readonly weekdays: number[];
  readonly dayHours?: { readonly sets: ReadonlyArray<{ readonly weekdays: number[] }> };
}

/** The weekdays a save body gives Brunch and Dinner, their different-hours days included. */
export function savedDays(saved: {
  body: { changes: { upsert: { scheduleServices: SavedRow[] } } };
}) {
  const rows = saved.body.changes.upsert.scheduleServices;
  const daysOf = (id: string) => {
    const row = rows.find((r) => r.venueServiceId === id);
    const sets = row?.dayHours?.sets ?? [];
    return [...(row?.weekdays ?? []), ...sets.flatMap((s) => s.weekdays)].sort();
  };
  return { brunch: daysOf("vs-lunch"), dinner: daysOf("vs-dinner") };
}
