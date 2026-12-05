import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import type { AvailabilityDaySummary } from "@mbe/types";
import { TimelineClosureNotice } from "./TimelineClosureNotice.js";

const read = vi.hoisted(() => ({
  data: null as unknown,
  params: null as unknown,
}));

vi.mock("../../hooks/useAvailability.js", () => ({
  useAvailabilityDays: (params: unknown) => {
    read.params = params;
    return { data: read.data, isLoading: false, error: null };
  },
}));
vi.mock("../../hooks/useVenueFormat.js", () => ({
  useVenueFormat: () => ({
    locale: "en-US",
    formatLocalTime: (hhmm: string) => hhmm,
    formatCalendarDate: () => "Friday, December 25",
  }),
}));

function day(overrides: Partial<AvailabilityDaySummary>): AvailabilityDaySummary {
  return {
    serviceDate: "2026-12-25",
    label: "Regular hours",
    scheduleId: null,
    serviceCount: 1,
    closures: [],
    bookingOpen: { online: true, phone: true, waitlist: true },
    ...overrides,
  } as AvailabilityDaySummary;
}

describe("TimelineClosureNotice (#10924)", () => {
  beforeEach(() => {
    read.data = null;
    read.params = null;
  });

  it("asks for just the selected date", () => {
    render(<TimelineClosureNotice venueId="v1" date="2026-12-25" />);
    expect(read.params).toMatchObject({ venueId: "v1", from: "2026-12-25", to: "2026-12-25" });
  });

  it("says so when the whole day is closed", () => {
    read.data = [
      day({
        label: "Closed",
        closures: [{ ruleId: "r1", targetKind: "venue", from: 0, to: 2880 }],
      }),
    ];
    render(<TimelineClosureNotice venueId="v1" date="2026-12-25" />);
    expect(screen.getByTestId("timeline-closure-notice")).toHaveTextContent("Closed");
  });

  it("names each closed time window", () => {
    read.data = [
      day({
        closures: [{ ruleId: "r2", targetKind: "venue", from: 22 * 60, to: 23 * 60 }],
      }),
    ];
    render(<TimelineClosureNotice venueId="v1" date="2026-12-25" />);
    expect(screen.getByTestId("timeline-closure-notice")).toHaveTextContent("22:00");
    expect(screen.getByTestId("timeline-closure-notice")).toHaveTextContent("23:00");
  });

  it("renders nothing on an ordinary open day", () => {
    read.data = [day({})];
    render(<TimelineClosureNotice venueId="v1" date="2026-12-25" />);
    expect(screen.queryByTestId("timeline-closure-notice")).toBeNull();
  });

  it("renders nothing while the day has not loaded", () => {
    render(<TimelineClosureNotice venueId="v1" date="2026-12-25" />);
    expect(screen.queryByTestId("timeline-closure-notice")).toBeNull();
  });
});
