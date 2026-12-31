import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StatRow, StatRowSkeleton } from "./StatRow.js";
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
    const figures = {
      "Today's Reservations": "5",
      "Expected Covers": "20",
      "Upcoming (2 hrs)": "3",
      Waitlist: "4",
      "Longest Wait (min)": "25",
      "Cancellation Rate": "10%",
    };
    for (const [name, value] of Object.entries(figures))
      expect(screen.getByRole("group", { name })).toHaveTextContent(value);
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  });

  it("shows an empty waitlist as 0", () => {
    render(<StatRow stats={{ ...STATS, waitlistCount: 0, longestWaitMinutes: 0 }} />);
    expect(screen.getByRole("group", { name: "Waitlist" })).toHaveTextContent("0");
    expect(screen.getByRole("group", { name: "Longest Wait (min)" })).toHaveTextContent("0");
  });

  it("shows a dash, not a zero, for a figure that is not known (#14663)", () => {
    render(<StatRow stats={{ ...STATS, waitlistCount: null, longestWaitMinutes: null }} />);
    expect(screen.getByRole("group", { name: "Waitlist, unavailable" })).toHaveTextContent("—");
    expect(
      screen.getByRole("group", { name: "Longest Wait (min), unavailable" })
    ).toHaveTextContent("—");
  });

  it("holds a place for each of the six tiles while loading", () => {
    render(<StatRowSkeleton />);
    expect(screen.getByRole("status").children).toHaveLength(6);
  });
});
