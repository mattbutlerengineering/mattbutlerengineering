import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const events = vi.hoisted(() => ({
  data: [
    {
      id: "e2",
      kind: "moved",
      actorId: "time-upgrade",
      createdAt: "2026-07-10T22:30:00.000Z",
    },
    { id: "e1", kind: "created", actorId: null, createdAt: "2026-07-02T18:05:00.000Z" },
    { id: "e0", kind: "status_changed", actorId: "u1", createdAt: "2026-07-02T18:06:00.000Z" },
  ],
}));

const changes = vi.hoisted(() => ({ data: [] as unknown[] }));

vi.mock("../../hooks/useTimeUpgrades.js", () => ({
  useReservationEvents: () => ({ data: events }),
  useVenueTimeUpgradeChanges: () => changes,
}));
vi.mock("../../contexts/venue-context-object.js", () => ({
  useOptionalVenue: () => ({
    selectedVenueId: "v1",
    selectedVenue: { id: "v1", ianaTimezone: "America/Toronto", currencyCode: "CAD" },
  }),
}));

import { TimeUpgradeHistorySection } from "./TimeUpgradeHistorySection.js";

afterEach(() => {
  vi.clearAllMocks();
  changes.data = [];
});

describe("TimeUpgradeHistorySection", () => {
  it("words and dates each event (#15009)", () => {
    render(<TimeUpgradeHistorySection venueId="v1" reservationId="r1" />);
    const rows = screen.getAllByRole("listitem").map((row) => row.textContent);
    expect(rows).toEqual([
      expect.stringMatching(/^Moved earlier automatically · Jul 10, 6:30\sPM$/),
      expect.stringMatching(/^Booked · Jul 2, 2:05\sPM$/),
      expect.stringMatching(/^Status changed · Jul 2, 2:06\sPM$/),
    ]);
  });

  it("says why an opt-in ended in words (#15090)", () => {
    changes.data = [
      {
        status: "EXPIRED",
        reason: "time_upgrade_expired",
        detailReason: "no_show",
        originalStartTime: "2026-07-10T23:00:00.000Z",
        currentStartTime: "2026-07-10T23:00:00.000Z",
        consistent: true,
        notification: null,
      },
    ];
    render(<TimeUpgradeHistorySection venueId="v1" reservationId="r1" />);
    expect(screen.getByText("Reason: guest didn't show")).toBeInTheDocument();
  });
});
