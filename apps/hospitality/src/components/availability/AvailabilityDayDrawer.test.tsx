import { afterEach, describe, it, expect, vi } from "vitest";
import { render, screen, within, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { axe } from "vitest-axe";
import { resolveDayV2, type ResolvedDayV2 } from "@mbe/availability";
import type { AvailabilityBlock, DateException } from "@mbe/types";
import { AvailabilityDayDrawer } from "./AvailabilityDayDrawer.js";
import { fixtureConfigV2, TEST_TZ } from "./test-fixture-v2.js";

const DATE = "2026-10-30"; // Friday

const VENUE_CLOSURE: AvailabilityBlock = {
  id: "blk-venue",
  targetKind: "venue",
  startsOn: DATE,
  endsOn: DATE,
  repeatWeekdays: [],
  excludedDates: [],
  window: null,
  source: "manual",
  guestMessage: "Closed for a private event",
  staffNote: "Smith wedding",
};

const EARLY_DINNER: DateException = {
  id: "ex-early",
  kind: "different_hours",
  startsOn: DATE,
  endsOn: DATE,
  source: "manual",
  services: {
    version: 1,
    services: [
      {
        venueServiceId: "vs-lunch",
        opensAt: 690,
        lastSeatingAt: 840,
        closesAt: 900,
        seating: { version: 1, interval: 15 },
        bookingTypes: ["online", "phone"],
      },
      {
        venueServiceId: "vs-dinner",
        opensAt: 1020,
        lastSeatingAt: 1200,
        closesAt: 1260,
        seating: { version: 1, interval: 15 },
        bookingTypes: ["online", "phone"],
      },
    ],
  },
};

const PARTY_CLOSURE: AvailabilityBlock = {
  id: "blk-party",
  targetKind: "venue",
  startsOn: DATE,
  endsOn: DATE,
  repeatWeekdays: [],
  excludedDates: [],
  window: { version: 1, from: 1320, to: 1380 },
  source: "manual",
};

const ONLINE_CLOSURE: AvailabilityBlock = {
  id: "blk-online",
  targetKind: "channel",
  channels: ["online"],
  startsOn: DATE,
  endsOn: DATE,
  repeatWeekdays: [],
  excludedDates: [],
  source: "manual",
};

const resolveFixtureDay = (
  dateExceptions: readonly DateException[] = [],
  availabilityBlocks: readonly AvailabilityBlock[] = [],
  date = DATE
): ResolvedDayV2 =>
  resolveDayV2(
    {
      timezone: TEST_TZ,
      config: fixtureConfigV2({ dateExceptions, availabilityBlocks }),
    },
    date
  );

const AXE_OPTIONS = { rules: { "color-contrast": { enabled: false } } };

const STACKED = resolveFixtureDay([EARLY_DINNER], [PARTY_CLOSURE, ONLINE_CLOSURE]);
const REGULAR_ONLY = resolveFixtureDay();
const CLOSED: ResolvedDayV2 = { ...REGULAR_ONLY, services: [], explanation: [] };

type Props = React.ComponentProps<typeof AvailabilityDayDrawer>;

function renderDrawer(props: Partial<Props> = {}) {
  const onClose = vi.fn();
  const utils = render(
    <MemoryRouter>
      <main>
        <AvailabilityDayDrawer
          date={DATE}
          day={STACKED}
          isLoading={false}
          error={null}
          viewerRole="manager"
          onClose={onClose}
          {...props}
        />
      </main>
    </MemoryRouter>
  );
  return { ...utils, onClose };
}

function setViewportWidth(width: number) {
  window.matchMedia = vi.fn((query: string) => {
    const max = /\(max-width:\s*(\d+)px\)/.exec(query);
    return {
      media: query,
      matches: max ? width <= Number(max[1]) : false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
  }) as unknown as typeof window.matchMedia;
}

describe("a closed day says what guests are told and why, to a Host as to a Manager", () => {
  it.each(["manager", "host"] as const)("for a %s", (viewerRole) => {
    renderDrawer({
      day: resolveFixtureDay([], [VENUE_CLOSURE]),
      viewerRole,
      availabilityBlocks: [VENUE_CLOSURE],
    });
    expect(
      screen.getByText("Message for guests: “Closed for a private event”")
    ).toBeInTheDocument();
    expect(screen.getByText("Staff note: Smith wedding")).toBeInTheDocument();
  });
});

describe("AvailabilityDayDrawer", () => {
  afterEach(() => {
    Reflect.deleteProperty(window, "matchMedia");
  });

  it("names the holiday a date falls on under its title, and nothing on an ordinary day", () => {
    const { unmount } = renderDrawer({ date: "2026-12-25" });
    expect(
      screen.getByRole("dialog", { name: "Friday, December 25", description: "Christmas Day" })
    ).toBeInTheDocument();
    unmount();
    renderDrawer();
    expect(screen.getByRole("dialog", { name: "Friday, October 30" })).not.toHaveAttribute(
      "aria-describedby"
    );
  });

  it("is full screen on a phone (ux.md S2)", () => {
    setViewportWidth(390);
    renderDrawer();
    expect(screen.getByRole("dialog").className).toMatch(/full/);
  });

  it("keeps the side-panel width on a desktop", () => {
    setViewportWidth(1280);
    renderDrawer();
    expect(screen.getByRole("dialog").className).not.toMatch(/full/);
  });

  it("titles the drawer with the date and opens with a plain summary", () => {
    renderDrawer();
    const dialog = screen.getByRole("dialog", { name: /Friday, October 30/ });
    expect(within(dialog).getByText("Open for Lunch and Dinner.")).toBeInTheDocument();
  });

  it("lists the explanation layers when multiple layers apply", () => {
    renderDrawer();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Why this day" })).toBeInTheDocument();
    const layers = within(dialog).getAllByRole("listitem");
    expect(layers.length).toBeGreaterThanOrEqual(2);
  });

  it("shows only the plain summary while the regular week is the sole layer", () => {
    renderDrawer({ day: REGULAR_ONLY });
    expect(screen.queryByRole("heading", { name: "Why this day" })).not.toBeInTheDocument();
    expect(screen.getByText("Open for Lunch and Dinner.")).toBeInTheDocument();
  });

  it("explains a closed day with no layers", () => {
    renderDrawer({ day: CLOSED });
    expect(
      screen.getByText("Closed. Your regular hours don't include Friday.")
    ).toBeInTheDocument();
  });

  it("gives a Host the view-only note and no edit controls", () => {
    renderDrawer({ viewerRole: "host" });
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText("Only managers change hours. For tonight, use the Tonight panel.")
    ).toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: /remove|edit|save|close…/i })
    ).not.toBeInTheDocument();
  });

  it("shows a skeleton while loading and a retry on error", () => {
    const { rerender, onClose } = renderDrawer({ day: undefined, isLoading: true });
    expect(screen.queryByText("Why this day")).not.toBeInTheDocument();
    const onRetry = vi.fn();
    rerender(
      <MemoryRouter>
        <main>
          <AvailabilityDayDrawer
            date={DATE}
            day={undefined}
            isLoading={false}
            error="Network down"
            viewerRole="host"
            onClose={onClose}
            onRetry={onRetry}
          />
        </main>
      </MemoryRouter>
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't load why this day looks this way"
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Network down");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalled();
  });

  it("renders nothing when no day is open", () => {
    renderDrawer({ date: null, day: undefined });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes from Escape", () => {
    const { onClose } = renderDrawer();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("has no axe violations", async () => {
    renderDrawer({ viewerRole: "host" });
    expect((await axe(document.body, AXE_OPTIONS)).violations).toEqual([]);
  });
});
