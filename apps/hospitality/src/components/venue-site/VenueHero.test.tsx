import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ComponentProps } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { OperatingHours, VenueProfile } from "@mbe/types";
import { VenueHero } from "./VenueHero.js";

const hours: OperatingHours = {
  monday: { open: "17:00", close: "22:00" },
  tuesday: { open: "17:00", close: "22:00" },
  wednesday: { open: "17:00", close: "22:00" },
  thursday: { open: "17:00", close: "22:00" },
  friday: { open: "17:00", close: "23:00" },
  saturday: { open: "17:00", close: "23:00" },
  sunday: { closed: true, open: "00:00", close: "00:00" },
};

const profile: VenueProfile = {
  type: "fine_dining",
  cuisines: ["Italian", "Seafood"],
  description: "Handmade pasta and a long wine list.",
  address: {
    line1: "12 Main St & 5th",
    city: "Brooklyn",
    region: "NY",
    postalCode: "11201",
    country: "US",
  },
  website: "https://example.com/grand",
};

// Wednesday 2026-12-16 19:00 in New York (00:00 UTC on the 17th).
const NOW = new Date("2026-12-17T00:00:00Z");

function renderHero(p: VenueProfile | undefined, h: OperatingHours | null) {
  return render(
    <VenueHero
      name="The Grand Table"
      profile={p}
      operatingHours={h}
      ianaTimezone="America/New_York"
      now={NOW}
    />
  );
}

describe("VenueHero", () => {
  it("lists each period of a day that closes between services", () => {
    const periods = [
      { open: "12:00", close: "14:00" },
      { open: "18:00", close: "22:00" },
    ];
    renderHero(profile, { ...hours, monday: { open: "12:00", close: "22:00", periods } });
    fireEvent.click(screen.getByRole("button", { name: "All hours" }));
    const monday = screen.getByText("Monday").closest("li")!;
    expect(monday).toHaveTextContent("12:00 PM – 2:00 PM, 6:00 PM – 10:00 PM");
  });

  it("titles the details as a named section, now that they follow the booking card", () => {
    renderHero(profile, hours);
    const heading = screen.getByRole("heading", { level: 2, name: "Before you go" });
    expect(screen.getByRole("region", { name: "Before you go" })).toContainElement(heading);
  });

  it("shows description, cuisines, open-now chip, today's hours, directions and website with weekly hours collapsed by default", () => {
    renderHero(profile, hours);
    expect(screen.getByText("Handmade pasta and a long wine list.")).toBeInTheDocument();
    expect(screen.getByText(/Italian/)).toBeInTheDocument();
    expect(screen.getByText(/Open now/)).toBeInTheDocument();
    expect(screen.getByText(/Closes at/)).toBeInTheDocument();
    // Today's hours (Wednesday 17:00-22:00) are visible immediately without expanding.
    expect(screen.getByTestId("venue-today-hours")).toHaveTextContent(/5:00\s*PM.*10:00\s*PM/i);

    // Full 7-day weekly hours list starts collapsed so the booking widget stays above the fold on mobile.
    expect(screen.queryByRole("list", { name: "Hours" })).not.toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: /all hours/i });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).not.toHaveAttribute("aria-controls");

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const hoursList = screen.getByRole("list", { name: "Hours" });
    expect(toggle).toHaveAttribute("aria-controls", hoursList.id);
    expect(within(hoursList).getAllByRole("listitem")).toHaveLength(7);
    expect(within(hoursList).getByText("Sunday").closest("li")).toHaveTextContent("Closed");

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("list", { name: "Hours" })).not.toBeInTheDocument();

    expect(screen.getByText("12 Main St & 5th, Brooklyn, NY 11201")).toBeInTheDocument();
    const directions = screen.getByRole("link", { name: /Get directions/ });
    const href = new URL(directions.getAttribute("href") ?? "");
    expect(href.searchParams.get("query")).toContain("12 Main St & 5th");

    const website = screen.getByRole("link", { name: /Visit website/ });
    expect(website).toHaveAttribute("href", "https://example.com/grand");
    expect(website).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("renders nothing for an empty profile and no hours", () => {
    const { container } = renderHero({}, null);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when the profile is absent", () => {
    const { container } = renderHero(undefined, null);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows hours only for an empty profile: no empty headings, no dead links", () => {
    renderHero({}, hours);
    expect(screen.getByTestId("venue-today-hours")).toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: /all hours/i });
    fireEvent.click(toggle);
    expect(screen.getByRole("list", { name: "Hours" })).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "" })).not.toBeInTheDocument();
  });

  it("says when the venue opens next while closed", () => {
    // Sunday 2026-12-20 12:00 New York: closed all day, opens Monday.
    render(
      <VenueHero
        name="The Grand Table"
        profile={{}}
        operatingHours={hours}
        ianaTimezone="America/New_York"
        now={new Date("2026-12-20T17:00:00Z")}
      />
    );
    expect(screen.getByText(/Closed · Opens tomorrow at/)).toBeInTheDocument();
  });
});

describe("VenueHero overflow and clock (#12559)", () => {
  it("wraps long unbroken text and lets flex rows shrink at 375px", () => {
    const css = readFileSync(join(import.meta.dirname, "VenueHero.module.css"), "utf8");
    expect(css).toMatch(/\.hero\s*\{[^}]*overflow-wrap:\s*anywhere/);
    expect(css).toMatch(/\.hero\s*\{[^}]*min-inline-size:\s*0/);
    expect(css).toMatch(/\.hoursRow\s*>\s*\*\s*\{[^}]*min-inline-size:\s*0/);
  });

  it("refreshes the open-now chip as time passes when no clock is pinned", () => {
    vi.useFakeTimers();
    try {
      // 21:59 in New York, one minute before the 22:00 close.
      vi.setSystemTime(new Date("2026-12-17T02:59:00Z"));
      render(
        <VenueHero
          name="The Grand Table"
          profile={profile}
          operatingHours={hours}
          ianaTimezone="America/New_York"
        />
      );
      expect(screen.getByText(/Open now/)).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(2 * 60_000);
      });
      expect(screen.queryByText(/Open now/)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("refreshes immediately when a hidden tab becomes visible again (#12584)", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-17T02:59:00Z"));
      render(
        <VenueHero
          name="The Grand Table"
          profile={profile}
          operatingHours={hours}
          ianaTimezone="America/New_York"
        />
      );
      // Past closing without the interval firing, as on a throttled background tab.
      vi.setSystemTime(new Date("2026-12-17T03:30:00Z"));
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(screen.queryByText(/Open now/)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears the interval and visibility listener on unmount (#12584)", () => {
    const clearSpy = vi.spyOn(globalThis, "clearInterval");
    const removeSpy = vi.spyOn(document, "removeEventListener");
    const { unmount } = render(
      <VenueHero
        name="The Grand Table"
        profile={profile}
        operatingHours={hours}
        ianaTimezone="America/New_York"
      />
    );
    unmount();
    expect(clearSpy).toHaveBeenCalled();
    expect(removeSpy).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
    clearSpy.mockRestore();
    removeSpy.mockRestore();
  });

  it("starts no interval when the clock is pinned (#12584)", () => {
    const setSpy = vi.spyOn(globalThis, "setInterval");
    renderHero(profile, hours);
    expect(setSpy).not.toHaveBeenCalled();
    setSpy.mockRestore();
  });

  it("renders a 280-character unbroken description and every hours row when expanded (#12584)", () => {
    const description = "a".repeat(280);
    renderHero({ description }, hours);
    expect(screen.getByText(description)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /all hours/i }));
    expect(screen.getAllByRole("listitem")).toHaveLength(7);
  });
});

describe("VenueHero on a date the venue is closed", () => {
  it("does not say open, and reads today's hours as closed", () => {
    render(
      <VenueHero
        name="The Grand Table"
        profile={profile}
        operatingHours={hours}
        ianaTimezone="America/New_York"
        now={NOW}
        dateOverrides={{ "2026-12-16": [] }}
      />
    );
    expect(screen.queryByText(/Open now/)).not.toBeInTheDocument();
    expect(screen.getByText(/Opens tomorrow/)).toBeInTheDocument();
    expect(screen.queryByText("5:00 PM – 10:00 PM")).not.toBeInTheDocument();
  });
});

describe("VenueHero before the real hours are known (#14709)", () => {
  it("claims nothing about today, and still offers the regular week", () => {
    render(
      <VenueHero
        name="The Grand Table"
        profile={profile}
        operatingHours={hours}
        ianaTimezone="America/New_York"
        now={NOW}
        dateOverrides={null}
      />
    );
    expect(screen.queryByText(/Open now|Opens/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("venue-today-hours")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /all hours/i })).toBeInTheDocument();
  });
});

describe("VenueHero on a date with changed hours (#14540)", () => {
  it("follows tonight's hours, not the plain week", () => {
    render(
      <VenueHero
        name="The Grand Table"
        profile={profile}
        operatingHours={hours}
        ianaTimezone="America/New_York"
        now={NOW}
        dateOverrides={{ "2026-12-16": [{ from: 1020, to: 1200 }] }}
      />
    );
    expect(screen.getByText(/Open now.*8:00 PM/)).toBeInTheDocument();
    expect(screen.getByTestId("venue-today-hours")).toHaveTextContent("5:00 PM – 8:00 PM");
  });
});

describe("VenueHero while last night still runs (#14869)", () => {
  const lateSaturday: OperatingHours = { ...hours, saturday: { open: "17:00", close: "02:00" } };
  const renderAt = (now: string, over: Partial<ComponentProps<typeof VenueHero>> = {}) =>
    render(
      <VenueHero
        name="The Grand Table"
        profile={profile}
        operatingHours={lateSaturday}
        ianaTimezone="America/New_York"
        now={new Date(now)}
        {...over}
      />
    );

  it("shows that night's hours next to the open-now line, not the closed day's", () => {
    // Sunday 2026-12-20 00:30 in New York.
    renderAt("2026-12-20T05:30:00Z");
    expect(screen.getByText(/Open now.*2:00 AM/)).toBeInTheDocument();
    expect(screen.getByTestId("venue-today-hours")).toHaveTextContent("5:00 PM – 2:00 AM");
  });

  it("reads that night's special hours the same way", () => {
    renderAt("2026-12-20T05:30:00Z", {
      dateOverrides: { "2026-12-19": [{ from: 1200, to: 1500 }] },
    });
    expect(screen.getByTestId("venue-today-hours")).toHaveTextContent("8:00 PM – 1:00 AM");
  });

  it("turns to the new day once that night has closed", () => {
    // 03:00, an hour after closing.
    renderAt("2026-12-20T08:00:00Z");
    expect(screen.getByTestId("venue-today-hours")).toHaveTextContent("Closed");
  });
});
