import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import type { AvailabilityDaySummary } from "@mbe/types";
import { AvailabilityCalendar } from "./AvailabilityCalendar.js";
import * as daySummary from "./day-summary.js";

vi.mock("./day-summary.js", async (importOriginal) => {
  const actual = await importOriginal<typeof daySummary>();
  return { ...actual, presentDay: vi.fn(actual.presentDay) };
});

const OPEN = { online: true, phone: true, waitlist: true };
const DATES = ["2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30"];
const DAYS: AvailabilityDaySummary[] = DATES.map((serviceDate) => ({
  serviceDate,
  label: "Weeknight",
  scheduleId: "s1",
  serviceCount: 1,
  closures: [],
  bookingOpen: OPEN,
  services: [],
}));

function calendar(selection: string[]) {
  return (
    <main>
      <AvailabilityCalendar
        view="week"
        anchor="2026-10-30"
        today="2026-10-28"
        days={DAYS}
        isLoading={false}
        selection={selection}
        onSelectionChange={vi.fn()}
        onOpenDay={vi.fn()}
        onAnchorChange={vi.fn()}
      />
    </main>
  );
}

describe("AvailabilityCalendar render cost", () => {
  it("does not recompute day descriptions when only the selection changes", () => {
    const { rerender } = render(calendar([]));
    const presentDay = vi.mocked(daySummary.presentDay);
    const afterFirstRender = presentDay.mock.calls.length;
    expect(afterFirstRender).toBeGreaterThan(0);

    rerender(calendar(["2026-10-27"]));
    rerender(calendar(["2026-10-27", "2026-10-28"]));

    expect(presentDay.mock.calls.length).toBe(afterFirstRender);
  });
});
