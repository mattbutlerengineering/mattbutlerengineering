import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { RialtoProvider } from "@mattbutlerengineering/rialto";
import { Telemetry } from "./Telemetry";

// Telemetry explicitly asserts non-reduced-motion vibe durations (e.g. 0.09s), so
// override setupTests' reduced-motion matchMedia for this file only and restore it
// in afterAll so sibling files sharing a vmThreads worker keep reduced motion.
let originalMatchMedia: typeof window.matchMedia;
beforeAll(() => {
  originalMatchMedia = window.matchMedia;
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

afterAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: originalMatchMedia,
  });
});

// The route always renders inside DemoLayout's provider in production, and it
// reads the resolved theme from that environment.
function renderRoute(search = "") {
  return render(
    <MemoryRouter initialEntries={[`/demos/telemetry${search}`]}>
      <RialtoProvider theme="dark">
        <Telemetry />
      </RialtoProvider>
    </MemoryRouter>
  );
}

function hudVibeStyle(container: HTMLElement): string {
  const hud = container.querySelector("[data-feed-state]");
  return hud?.closest("div[style]")?.getAttribute("style") ?? "";
}

describe("Telemetry HUD", () => {
  it("renders all four regions", () => {
    renderRoute("?frozen=1");

    expect(screen.getByRole("region", { name: "Session status" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Zones" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Vitals" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Event feed" })).toBeInTheDocument();
  });

  it("mounts the zone grid, its sort button, and the vibe switch on first paint", () => {
    const { container } = renderRoute("?frozen=1");

    expect(screen.getByRole("grid", { name: "Zone times" })).toBeInTheDocument();
    const zoneSort = screen.getByRole("button", { name: "Zone" });
    expect(zoneSort.tabIndex).toBeGreaterThanOrEqual(0);
    expect(screen.getByRole("radio", { name: "Game" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Default" })).toBeInTheDocument();

    const labels = [...container.querySelectorAll<HTMLElement>("button, [role='radio']")]
      .filter((el) => !el.hasAttribute("disabled") && el.tabIndex >= 0)
      .map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim());
    expect(labels).toEqual(expect.arrayContaining(["Zone", "Game"]));
    expect(container.querySelectorAll("table")).toHaveLength(1);
  });

  it("hands the event ticker a start-aligned board class", () => {
    renderRoute("?frozen=1");

    const feed = screen.getByRole("region", { name: "Event feed" });
    expect(feed.querySelector(".tickerBoard")).not.toBeNull();
  });

  it("marks the current zone, and only that zone", () => {
    renderRoute("?frozen=1");

    // Frame 0's active zone is the first of the session's zones.
    expect(screen.getByLabelText("Pit Exit is the current zone")).toBeInTheDocument();
    expect(screen.queryByLabelText("Main Straight is the current zone")).not.toBeInTheDocument();
  });

  describe("with ?frozen=1", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("is live immediately and never advances", () => {
      const { container } = renderRoute("?frozen=1");

      expect(container.querySelector("[data-feed-state]")).toHaveAttribute(
        "data-feed-state",
        "live"
      );
      const before = screen.getByRole("region", { name: "Zones" }).textContent;

      act(() => {
        vi.advanceTimersByTime(30_000);
      });

      expect(screen.getByRole("region", { name: "Zones" }).textContent).toBe(before);
    });
  });

  it("shows the connecting state before the first frame arrives", () => {
    const { container } = renderRoute();

    expect(container.querySelector("[data-feed-state]")).toHaveAttribute(
      "data-feed-state",
      "connecting"
    );
  });
});

describe("page heading", () => {
  it("exposes a single level-one heading", () => {
    renderRoute();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
});

describe("route-local vibe switch", () => {
  it("lands under the game vibe", () => {
    const { container } = renderRoute("?frozen=1");

    expect(screen.getByRole("radio", { name: "Game" })).toBeChecked();
    expect(hudVibeStyle(container)).toContain("0.09s");
  });

  it("swaps the vibe immediately, with no confirmation step", async () => {
    const user = userEvent.setup();
    const { container } = renderRoute("?frozen=1");

    await user.click(screen.getByRole("radio", { name: "Default" }));

    expect(screen.getByRole("radio", { name: "Default" })).toBeChecked();
    expect(hudVibeStyle(container)).not.toContain("0.09s");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the choice off storage and out of every other route", async () => {
    const user = userEvent.setup();
    const { unmount } = renderRoute("?frozen=1");

    await user.click(screen.getByRole("radio", { name: "Default" }));

    expect(window.localStorage.length).toBe(0);

    // Navigating away and back is a fresh mount — the switch does not survive it.
    unmount();
    renderRoute("?frozen=1");

    expect(screen.getByRole("radio", { name: "Game" })).toBeChecked();
  });
});

describe("feed states", () => {
  function rowCounts(container: HTMLElement) {
    return {
      zones: container.querySelectorAll('[aria-label="Zones"] tbody tr').length,
      vitals: container.querySelectorAll("[data-vital]").length,
    };
  }

  it("stands by with placeholder glyphs, never blank slots", () => {
    renderRoute("?feed=empty");

    expect(screen.getByText("STANDBY")).toBeInTheDocument();
    expect(screen.getAllByText("––").length).toBeGreaterThan(0);
  });

  it("shows skeleton value slots while connecting", () => {
    const { container } = renderRoute();

    expect(container.querySelectorAll("[data-skeleton-slot]").length).toBeGreaterThan(0);
  });

  it("retains stale values, dimmed and labelled with their capture time", () => {
    const { container } = renderRoute("?feed=stale");

    expect(screen.getByText(/STALE/)).toBeInTheDocument();
    // The capture time comes from the frame clock, so it is stable.
    expect(screen.getByText(/captured 00:00/)).toBeInTheDocument();
    expect(container.querySelector('[data-feed-state="stale"]')).toHaveAttribute("data-dimmed");
    expect(screen.getByRole("button", { name: /reconnect/i })).toBeInTheDocument();
  });

  describe("hold", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("retains real values under a HOLD label, not dimmed and with no reconnect", () => {
      const { container } = renderRoute("?feed=hold");

      const status = screen.getByRole("region", { name: "Session status" });
      expect(within(status).getByText("HOLD")).toBeInTheDocument();
      expect(container.querySelector("[data-feed-state]")).toHaveAttribute(
        "data-feed-state",
        "hold"
      );
      expect(screen.queryAllByText("––")).toHaveLength(0);
      expect(container.querySelectorAll("[data-skeleton-slot]")).toHaveLength(0);
      expect(container.querySelector("[data-feed-state]")).not.toHaveAttribute("data-dimmed");
      expect(screen.queryByRole("button", { name: /reconnect/i })).not.toBeInTheDocument();
    });

    it("retains the frame instead of ticking", () => {
      renderRoute("?feed=hold");
      // Let any one-shot settle from the first frame finish; that animation is
      // not a new frame, so it must not count as ticking.
      act(() => {
        vi.advanceTimersByTime(5_000);
      });
      const hud = () =>
        [
          screen.getByRole("region", { name: "Zones" }),
          screen.getByRole("region", { name: "Vitals" }),
          screen.getByRole("region", { name: "Session status" }),
        ].map((r) => r.textContent);
      const before = hud();

      act(() => {
        vi.advanceTimersByTime(30_000);
      });

      expect(hud()).toEqual(before);
    });
  });

  it("keeps the frame identical across every state", () => {
    const live = rowCounts(renderRoute("?frozen=1").container);
    const empty = rowCounts(renderRoute("?feed=empty").container);
    const connecting = rowCounts(renderRoute().container);
    const stale = rowCounts(renderRoute("?feed=stale").container);
    const hold = rowCounts(renderRoute("?feed=hold").container);

    expect(live.zones).toBeGreaterThan(0);
    expect(live.vitals).toBeGreaterThan(0);
    expect(empty).toEqual(live);
    expect(connecting).toEqual(live);
    expect(stale).toEqual(live);
    expect(hold).toEqual(live);
  });
});

describe("zone table accessibility", () => {
  it("gives every column header an accessible name", () => {
    renderRoute("?frozen=1");
    const headers = screen.getAllByRole("columnheader");
    expect(headers.length).toBeGreaterThan(0);
    for (const header of headers) {
      expect(header.textContent?.trim()).not.toBe("");
    }
  });
});
