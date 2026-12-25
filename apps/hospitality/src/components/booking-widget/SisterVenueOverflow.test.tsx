import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { axe } from "vitest-axe";
import type { OverflowSiblingAvailability } from "@mbe/types";
import { WidgetLocaleScope, WIDGET_LOCALE_STORAGE_KEY } from "./WidgetLocaleScope.js";
import { SisterVenueOverflow } from "./SisterVenueOverflow.js";

const SIBLINGS: OverflowSiblingAvailability[] = [
  {
    name: "Bistro East",
    slug: "bistro-east",
    ianaTimezone: "America/New_York",
    slots: ["2026-12-25T23:30:00Z", "2026-12-26T00:00:00Z"],
  },
  {
    name: "Patio West",
    slug: "patio-west",
    ianaTimezone: "America/Los_Angeles",
    slots: ["2026-12-26T03:00:00Z"],
  },
];

describe("SisterVenueOverflow (#13702)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("returns null when siblings list is empty or every sibling has no slots", () => {
    const { container: empty } = render(
      <SisterVenueOverflow siblings={[]} date="2026-12-25" partySize={4} />
    );
    expect(empty.firstChild).toBeNull();

    const { container: noSlots } = render(
      <SisterVenueOverflow
        siblings={[{ name: "Empty Sister", slug: "empty-sister", ianaTimezone: "UTC", slots: [] }]}
        date="2026-12-25"
        partySize={4}
      />
    );
    expect(noSlots.firstChild).toBeNull();
  });

  it("renders sibling venue name, time formatted in sibling timezone, and local timezone label", () => {
    render(<SisterVenueOverflow siblings={SIBLINGS} date="2026-12-25" partySize={4} />);

    expect(screen.getByRole("heading", { name: "Available at sister venues" })).toBeInTheDocument();

    const eastHeading = screen.getByRole("heading", { name: "Bistro East" });
    const eastCard = eastHeading.closest("section")!;
    expect(within(eastCard).getByText("Local time: Eastern Time")).toBeInTheDocument();
    expect(within(eastCard).getByRole("link", { name: /6:30 PM/ })).toBeInTheDocument();
    expect(within(eastCard).getByRole("link", { name: /7:00 PM/ })).toBeInTheDocument();

    const westHeading = screen.getByRole("heading", { name: "Patio West" });
    const westCard = westHeading.closest("section")!;
    expect(within(westCard).getByText("Local time: Pacific Time")).toBeInTheDocument();
    expect(within(westCard).getByRole("link", { name: /7:00 PM/ })).toBeInTheDocument();
  });

  it("links each slot to /book/:siblingSlug with date, partySize, time, and source=group_overflow", () => {
    render(<SisterVenueOverflow siblings={[SIBLINGS[0]!]} date="2026-12-25" partySize={4} />);

    const link = screen.getByRole("link", { name: /Bistro East.*6:30 PM.*Eastern Time/ });
    const href = link.getAttribute("href") ?? "";
    const url = new URL(href);
    expect(url.pathname).toMatch(/\/book\/bistro-east$/);
    expect(url.searchParams.get("date")).toBe("2026-12-25");
    expect(url.searchParams.get("partySize")).toBe("4");
    expect(url.searchParams.get("time")).toBe("2026-12-25T23:30:00Z");
    expect(url.searchParams.get("source")).toBe("group_overflow");
  });

  it("formats naive venue-local ISO slot strings without shifting timezone", () => {
    render(
      <SisterVenueOverflow
        siblings={[
          {
            name: "Local Bistro",
            slug: "local-bistro",
            ianaTimezone: "America/Chicago",
            slots: ["2026-12-25T19:15:00"],
          },
        ]}
        date="2026-12-25"
        partySize={2}
      />
    );

    expect(screen.getByRole("link", { name: /7:15 PM/ })).toBeInTheDocument();
    expect(screen.getByText("Local time: Central Time")).toBeInTheDocument();
  });

  it.each([
    {
      locale: "es-MX",
      heading: "Disponible en sedes hermanas",
      localTime: /Hora local:/,
    },
    {
      locale: "fr-CA",
      heading: "Disponible dans des établissements frères",
      localTime: /Heure locale :/,
    },
  ])("renders localized copy in $locale", async ({ locale, heading, localTime }) => {
    localStorage.setItem(WIDGET_LOCALE_STORAGE_KEY, locale);
    render(
      <WidgetLocaleScope>
        <SisterVenueOverflow siblings={[SIBLINGS[0]!]} date="2026-12-25" partySize={4} />
      </WidgetLocaleScope>
    );

    expect(await screen.findByRole("heading", { name: heading })).toBeInTheDocument();
    expect(screen.getByText(localTime)).toBeInTheDocument();
  });

  it("has no accessibility violations", async () => {
    const { container } = render(
      <SisterVenueOverflow siblings={SIBLINGS} date="2026-12-25" partySize={4} />
    );
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });
});
