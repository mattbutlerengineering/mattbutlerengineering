import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, render, screen, within } from "@testing-library/react";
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
  it("shows description, cuisines, open-now chip, hours, directions and website for a full profile", () => {
    renderHero(profile, hours);
    expect(screen.getByText("Handmade pasta and a long wine list.")).toBeInTheDocument();
    expect(screen.getByText(/Italian/)).toBeInTheDocument();
    expect(screen.getByText(/Open now/)).toBeInTheDocument();
    expect(screen.getByText(/Closes at/)).toBeInTheDocument();

    const hoursList = screen.getByRole("list", { name: "Hours" });
    expect(within(hoursList).getAllByRole("listitem")).toHaveLength(7);
    expect(within(hoursList).getByText("Sunday").closest("li")).toHaveTextContent("Closed");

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
});
