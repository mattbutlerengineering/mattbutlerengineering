import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StatRow } from "./StatRow.js";
import type { DashboardStats } from "../../hooks/useDashboardStatsQuery.js";

const STATS: DashboardStats = {
  totalReservations: 5,
  expectedCovers: 20,
  upcomingCount: 3,
  cancellationRate: 10,
  cancellationTrend: "neutral",
  waitlistCount: 4,
  longestWaitMinutes: 25,
  depositAtRiskCount: 0,
  noShowExposureCents: 0,
};

describe("StatRow", () => {
  it("shows every figure as the same kind of tile, the rate as a percentage", () => {
    render(<StatRow stats={STATS} />);
    expect(screen.getAllByRole("group")).toHaveLength(6);
    expect(screen.getByRole("group", { name: /^Expected Covers/ })).toHaveTextContent("20");
    expect(screen.getByRole("group", { name: /^Cancellation Rate/ })).toHaveTextContent("10%");
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  });

  it("shows a dash, not a zero, for a figure that is not known (#14663)", () => {
    render(<StatRow stats={{ ...STATS, waitlistCount: null, longestWaitMinutes: null }} />);
    expect(screen.getByRole("group", { name: "Waitlist, unavailable" })).toHaveTextContent("—");
    expect(
      screen.getByRole("group", { name: "Longest Wait (min), unavailable" })
    ).toHaveTextContent("—");
  });
});
