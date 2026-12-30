import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  data: null as null | {
    venueId: string;
    from: string;
    to: string;
    timeUpgradeMode: "DISABLED" | "OBSERVATION" | "ACTIVE";
    preferredTimeMatches: {
      moved: number;
      observedMatch: number;
      observedNoMatch: number;
      noMatch: number;
      stale: number;
      skippedRecursion: number;
    };
    directFills: number;
    subsequentReservations: number;
    futureRequestOffers: number;
    futureRequestClaims: number;
    futureRequestCompletedCovers: number;
    completedCovers: { total: number; upgraded: number; direct: number; subsequent: number };
    authorizations: { active: number; consumed: number; withdrawn: number; expired: number };
    notifications: {
      pending: number;
      processing: number;
      sent: number;
      failed: number;
      cancelled: number;
    };
    byServiceDate: [];
  },
}));

vi.mock("../../hooks/useTimeUpgrades.js", () => ({
  useVenueTimeUpgradeReport: () => ({
    data: mocks.data,
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

import { TimeUpgradePilotReport } from "./TimeUpgradePilotReport.js";

describe("TimeUpgradePilotReport (#13124)", () => {
  beforeEach(() => {
    mocks.data = null;
  });

  it("renders accessible empty state when there is no pilot activity", () => {
    mocks.data = {
      venueId: "v-1",
      from: "2026-07-10",
      to: "2026-07-10",
      timeUpgradeMode: "OBSERVATION",
      preferredTimeMatches: {
        moved: 0,
        observedMatch: 0,
        observedNoMatch: 0,
        noMatch: 0,
        stale: 0,
        skippedRecursion: 0,
      },
      directFills: 0,
      subsequentReservations: 0,
      futureRequestOffers: 0,
      futureRequestClaims: 0,
      futureRequestCompletedCovers: 0,
      completedCovers: { total: 0, upgraded: 0, direct: 0, subsequent: 0 },
      authorizations: { active: 0, consumed: 0, withdrawn: 0, expired: 0 },
      notifications: { pending: 0, processing: 0, sent: 0, failed: 0, cancelled: 0 },
      byServiceDate: [],
    };

    const page = <TimeUpgradePilotReport venueId="v-1" date="2026-07-10" locale="en-US" />;
    const { rerender } = render(page);
    expect(screen.getByText("No pilot activity for this date")).toBeInTheDocument();

    mocks.data = { ...mocks.data!, timeUpgradeMode: "DISABLED" };
    rerender(<TimeUpgradePilotReport venueId="v-1" date="2026-07-10" locale="en-CA" />);
    expect(screen.queryByTestId("time-upgrade-pilot-report")).toBeNull();
  });

  it("separates preferred-time moves, direct fills, subsequent reservations, and completed covers", () => {
    mocks.data = {
      venueId: "v-1",
      from: "2026-07-10",
      to: "2026-07-10",
      timeUpgradeMode: "DISABLED",
      preferredTimeMatches: {
        moved: 2,
        observedMatch: 1,
        observedNoMatch: 0,
        noMatch: 1,
        stale: 0,
        skippedRecursion: 0,
      },
      directFills: 5,
      subsequentReservations: 1,
      futureRequestOffers: 0,
      futureRequestClaims: 0,
      futureRequestCompletedCovers: 0,
      completedCovers: { total: 18, upgraded: 6, direct: 10, subsequent: 2 },
      authorizations: { active: 3, consumed: 2, withdrawn: 1, expired: 0 },
      notifications: { pending: 1, processing: 0, sent: 1, failed: 0, cancelled: 0 },
      byServiceDate: [],
    };

    render(<TimeUpgradePilotReport venueId="v-1" date="2026-07-10" locale="en-US" />);

    expect(screen.getByText("Preferred-time moves")).toBeInTheDocument();
    expect(screen.getByText("Direct fills")).toBeInTheDocument();
    expect(screen.getByText("Subsequent reservations")).toBeInTheDocument();
    expect(screen.getByText("Total completed covers")).toBeInTheDocument();
    expect(screen.getByText("18")).toBeInTheDocument();
    expect(screen.getByText("6")).toBeInTheDocument();
    expect(screen.getByText("10")).toBeInTheDocument();
  });

  it("shows consumed and expired authorization counts, not just active and withdrawn", () => {
    mocks.data = {
      venueId: "v-1",
      from: "2026-07-10",
      to: "2026-07-10",
      timeUpgradeMode: "ACTIVE",
      preferredTimeMatches: {
        moved: 2,
        observedMatch: 1,
        observedNoMatch: 0,
        noMatch: 1,
        stale: 0,
        skippedRecursion: 0,
      },
      directFills: 5,
      subsequentReservations: 1,
      futureRequestOffers: 0,
      futureRequestClaims: 0,
      futureRequestCompletedCovers: 0,
      completedCovers: { total: 18, upgraded: 6, direct: 10, subsequent: 2 },
      authorizations: { active: 3, consumed: 7, withdrawn: 1, expired: 4 },
      notifications: { pending: 1, processing: 0, sent: 1, failed: 0, cancelled: 0 },
      byServiceDate: [],
    };

    render(<TimeUpgradePilotReport venueId="v-1" date="2026-07-10" locale="en-US" />);

    expect(screen.getByText("Consumed")).toBeInTheDocument();
    expect(screen.getByText("7")).toBeInTheDocument();
    expect(screen.getByText("Expired")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
  });
});
