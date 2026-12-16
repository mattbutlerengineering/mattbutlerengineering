import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { NotifiedBadge } from "./NotifiedBadge.js";

vi.mock("../../hooks/useVenueFormat.js", () => ({
  useVenueFormat: () => ({
    locale: "en-US",
    timeZone: "UTC",
    formatTime: (iso: string) => `T${iso.slice(11, 16)}`,
  }),
}));

const NOTIFIED_AT = "2026-12-15T18:00:00Z";
const EXPIRES_AT = "2026-12-15T18:05:00Z";

describe("NotifiedBadge", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T18:00:30Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows Texted, when, and the claim countdown as text", () => {
    render(<NotifiedBadge notifiedAt={NOTIFIED_AT} expiresAt={EXPIRES_AT} />);
    expect(screen.getByTestId("notified-badge")).toHaveTextContent("Texted T18:00");
    expect(screen.getByTestId("notified-countdown")).toHaveTextContent("4:30");
  });

  it("counts down once a second", () => {
    render(<NotifiedBadge notifiedAt={NOTIFIED_AT} expiresAt={EXPIRES_AT} />);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByTestId("notified-countdown")).toHaveTextContent("4:29");
  });

  it("never goes negative once the window has closed", () => {
    render(<NotifiedBadge notifiedAt={NOTIFIED_AT} expiresAt={EXPIRES_AT} />);
    act(() => {
      vi.advanceTimersByTime(10 * 60_000);
    });
    expect(screen.queryByTestId("notified-countdown")).toBeNull();
    expect(screen.getByTestId("notified-badge")).toHaveTextContent("Texted T18:00");
    expect(screen.getByTestId("notified-badge").textContent).not.toMatch(/-/);
  });

  it("gives screen readers whole minutes, not seconds", () => {
    render(<NotifiedBadge notifiedAt={NOTIFIED_AT} expiresAt={EXPIRES_AT} />);
    expect(screen.getByText("About 5 minutes left to claim")).toBeInTheDocument();
    expect(screen.getByTestId("notified-countdown")).toHaveAttribute("aria-hidden", "true");
  });

  it("shows no countdown when there is no expiry", () => {
    render(<NotifiedBadge notifiedAt={NOTIFIED_AT} expiresAt={null} />);
    expect(screen.queryByTestId("notified-countdown")).toBeNull();
  });
});
