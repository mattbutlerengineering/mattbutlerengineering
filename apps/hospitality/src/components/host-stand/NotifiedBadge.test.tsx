import { describe, it, expect, vi, afterEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import type { WaitlistEntry } from "@mbe/types";
import { NotifiedBadge, claimRemainingMs } from "./NotifiedBadge.js";

vi.mock("../../hooks/useVenueFormat.js", () => ({
  useVenueFormat: () => ({
    locale: "en-US",
    timeZone: "UTC",
    formatTime: (iso: string) => `T${iso.slice(11, 16)}`,
  }),
}));

const NOW = new Date("2026-12-15T18:00:00Z");

function notified(over: Partial<WaitlistEntry> = {}): WaitlistEntry {
  return {
    id: "w1",
    venueId: "v1",
    partySize: 2,
    guestName: "Ada",
    guestPhone: "5551234567",
    position: 1,
    estimatedWaitMinutes: null,
    status: "notified",
    notifiedAt: "2026-12-15T17:58:00Z",
    expiresAt: "2026-12-15T18:03:00Z",
    createdAt: "2026-12-15T17:40:00Z",
    updatedAt: "2026-12-15T17:58:00Z",
    ...over,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("claimRemainingMs", () => {
  it("never goes negative", () => {
    expect(claimRemainingMs("2026-12-15T17:59:00Z", NOW.getTime())).toBe(0);
  });

  it("is null without a usable deadline", () => {
    expect(claimRemainingMs(null, NOW.getTime())).toBeNull();
    expect(claimRemainingMs("not a date", NOW.getTime())).toBeNull();
  });
});

describe("NotifiedBadge", () => {
  it("says Texted with the time left to claim", () => {
    vi.useFakeTimers({ now: NOW });
    render(<NotifiedBadge entry={notified()} />);
    expect(screen.getByText("Texted")).toBeInTheDocument();
    expect(screen.getByTestId("claim-countdown")).toHaveTextContent("3:00");
  });

  it("counts down as text once a second and never shows a negative", () => {
    vi.useFakeTimers({ now: NOW });
    render(<NotifiedBadge entry={notified({ expiresAt: "2026-12-15T18:00:02Z" })} />);
    expect(screen.getByTestId("claim-countdown")).toHaveTextContent("0:02");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByTestId("claim-countdown")).toHaveTextContent("0:01");
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByTestId("claim-countdown")).toHaveTextContent("0:00");
    expect(screen.queryByText(/-/)).toBeNull();
  });

  it("tells screen readers the minutes left, not every second", () => {
    vi.useFakeTimers({ now: NOW });
    render(<NotifiedBadge entry={notified()} />);
    expect(screen.getByTestId("claim-countdown")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("3 minutes left to claim")).toBeInTheDocument();
  });

  it("falls back to when it was texted when there is no deadline", () => {
    vi.useFakeTimers({ now: NOW });
    render(<NotifiedBadge entry={notified({ expiresAt: null })} />);
    expect(screen.queryByTestId("claim-countdown")).toBeNull();
    expect(screen.getByText(/Texted at T17:58/)).toBeInTheDocument();
  });

  it("distinguishes Emailed entries with a delivery delay hint", () => {
    vi.useFakeTimers({ now: NOW });
    render(<NotifiedBadge entry={notified({ notifiedChannel: "email" })} />);
    expect(screen.getByText("Emailed")).toBeInTheDocument();
    expect(screen.getByText("Email may take a moment")).toBeInTheDocument();
    expect(screen.queryByText("Texted")).toBeNull();
  });

  it("falls back to when it was emailed when there is no deadline", () => {
    vi.useFakeTimers({ now: NOW });
    render(<NotifiedBadge entry={notified({ notifiedChannel: "email", expiresAt: null })} />);
    expect(screen.getByText(/Emailed at T17:58/)).toBeInTheDocument();
  });
});
