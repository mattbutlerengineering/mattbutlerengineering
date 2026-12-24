import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import { TapeChart } from "./TapeChart";
import { useTapeChartLayout, applyReservationEvent } from "./useTapeChartLayout";
import { mergeStrings } from "./defaultStrings";
import { daysBetween, addDays } from "./dateMath";
import type { TapeChartReservation, TapeChartRoom } from "./types";

const ROOMS: TapeChartRoom[] = [
  { id: "r1", name: "101" },
  { id: "r2", name: "102" },
];

function buildReservation(partial: Partial<TapeChartReservation>): TapeChartReservation {
  return {
    id: partial.id ?? "res-1",
    roomId: partial.roomId ?? "r1",
    start: partial.start ?? "2026-04-20",
    end: partial.end ?? "2026-04-23",
    status: partial.status ?? "confirmed",
    guestName: partial.guestName ?? "Jane Doe",
    ratePerNight: partial.ratePerNight,
    currency: partial.currency,
    ...partial,
  };
}

describe("dateMath", () => {
  it("computes whole days between ISO dates", () => {
    expect(daysBetween("2026-04-20", "2026-04-23")).toBe(3);
    expect(daysBetween("2026-04-23", "2026-04-20")).toBe(-3);
  });

  it("adds days correctly across month boundaries", () => {
    expect(addDays("2026-04-30", 1)).toBe("2026-05-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("useTapeChartLayout", () => {
  it("positions a simple reservation at the right offset and span", () => {
    const reservations = [buildReservation({ start: "2026-04-22", end: "2026-04-25" })];
    const { result } = renderHook(() =>
      useTapeChartLayout(reservations, ROOMS, "2026-04-20", "2026-04-27")
    );
    const bars = result.current.barsByRoom.get("r1")!;
    expect(bars).toHaveLength(1);
    expect(bars[0]!.startOffset).toBe(2);
    expect(bars[0]!.span).toBe(3); // end-exclusive: Apr 22–25 = 3 nights
    expect(bars[0]!.clippedStart).toBe(false);
    expect(bars[0]!.clippedEnd).toBe(false);
  });

  it("clips reservations that extend before startDate", () => {
    const reservations = [buildReservation({ start: "2026-04-18", end: "2026-04-23" })];
    const { result } = renderHook(() =>
      useTapeChartLayout(reservations, ROOMS, "2026-04-20", "2026-04-27")
    );
    const bars = result.current.barsByRoom.get("r1")!;
    expect(bars[0]!.startOffset).toBe(0);
    expect(bars[0]!.span).toBe(3);
    expect(bars[0]!.clippedStart).toBe(true);
  });

  it("clips reservations that extend past endDate", () => {
    const reservations = [buildReservation({ start: "2026-04-25", end: "2026-04-30" })];
    const { result } = renderHook(() =>
      useTapeChartLayout(reservations, ROOMS, "2026-04-20", "2026-04-27")
    );
    const bars = result.current.barsByRoom.get("r1")!;
    expect(bars[0]!.startOffset).toBe(5);
    expect(bars[0]!.span).toBe(2);
    expect(bars[0]!.clippedEnd).toBe(true);
  });

  it("excludes cancelled and no-show reservations from positioning", () => {
    const reservations = [
      buildReservation({ id: "a", status: "cancelled" }),
      buildReservation({ id: "b", status: "noShow" }),
      buildReservation({ id: "c", status: "confirmed" }),
    ];
    const { result } = renderHook(() =>
      useTapeChartLayout(reservations, ROOMS, "2026-04-20", "2026-04-27")
    );
    expect(result.current.barsByRoom.get("r1")).toHaveLength(1);
    expect(result.current.barsByRoom.get("r1")![0]!.reservation.id).toBe("c");
  });

  it("assigns overlapping reservations to separate lanes", () => {
    const reservations = [
      buildReservation({ id: "a", start: "2026-04-20", end: "2026-04-24" }),
      buildReservation({ id: "b", start: "2026-04-22", end: "2026-04-26" }),
    ];
    const { result } = renderHook(() =>
      useTapeChartLayout(reservations, ROOMS, "2026-04-20", "2026-04-27")
    );
    const bars = result.current.barsByRoom.get("r1")!;
    const lanes = bars.map((b) => b.lane).sort();
    expect(lanes).toEqual([0, 1]);
    expect(result.current.maxLanes).toBeGreaterThanOrEqual(2);
    expect(result.current.laneCountByRoom.get("r1")).toBe(2);
    expect(result.current.laneCountByRoom.get("r2")).toBe(1);
  });

  it("does not mutate its inputs and returns fresh bar objects", () => {
    const reservations = [
      buildReservation({ id: "a", start: "2026-04-20", end: "2026-04-24" }),
      buildReservation({ id: "b", start: "2026-04-22", end: "2026-04-26" }),
    ];
    const snapshot = structuredClone(reservations);
    const { result } = renderHook(() =>
      useTapeChartLayout(reservations, ROOMS, "2026-04-20", "2026-04-27")
    );
    expect(reservations).toEqual(snapshot);
    const bars = result.current.barsByRoom.get("r1")!;
    expect(bars).toHaveLength(2);
    // The consumer's reservation object is referenced by identity, never copied…
    expect(bars[0]!.reservation).toBe(reservations[0]);
    // …but the bar itself is a fresh object, not any input.
    for (const bar of bars) {
      expect(reservations).not.toContain(bar);
    }
  });

  it("marks every overlapping bar as a conflict by default", () => {
    const reservations = [
      buildReservation({ id: "a", start: "2026-04-20", end: "2026-04-24" }),
      buildReservation({ id: "b", start: "2026-04-22", end: "2026-04-26" }),
      buildReservation({ id: "c", start: "2026-04-26", end: "2026-04-27" }),
    ];
    const { result } = renderHook(() =>
      useTapeChartLayout(reservations, ROOMS, "2026-04-20", "2026-04-27")
    );
    const byId = new Map(result.current.barsByRoom.get("r1")!.map((b) => [b.reservation.id, b]));
    expect(byId.get("a")!.overlap).toBe("conflict");
    expect(byId.get("b")!.overlap).toBe("conflict");
    expect(byId.get("c")!.overlap).toBeUndefined();
  });

  it("invokes classifyOverlap once per overlapping pair, earlier start first", () => {
    const reservations = [
      buildReservation({ id: "a", start: "2026-04-20", end: "2026-04-24" }),
      buildReservation({ id: "b", start: "2026-04-22", end: "2026-04-26" }),
      buildReservation({ id: "c", start: "2026-04-26", end: "2026-04-27" }),
    ];
    const classify = vi.fn(() => "shared" as const);
    const { result } = renderHook(() =>
      useTapeChartLayout(reservations, ROOMS, "2026-04-20", "2026-04-27", classify)
    );
    expect(classify).toHaveBeenCalledTimes(1);
    expect(classify).toHaveBeenCalledWith(reservations[0], reservations[1]);
    const byId = new Map(result.current.barsByRoom.get("r1")!.map((b) => [b.reservation.id, b]));
    expect(byId.get("a")!.overlap).toBe("shared");
    expect(byId.get("b")!.overlap).toBe("shared");
    expect(byId.get("c")!.overlap).toBeUndefined();
  });

  it("orders classify() args by real start when both reservations clip to the window edge", () => {
    // Both reservations clip to startOffset 0 at "2026-04-20", so the comparator's
    // secondary sort (span) would otherwise put the shorter-spanning "b" (real start
    // 2026-04-15) ahead of "a" (real start 2026-04-10) in the sorted-array order.
    const reservations = [
      buildReservation({ id: "a", start: "2026-04-10", end: "2026-04-25" }),
      buildReservation({ id: "b", start: "2026-04-15", end: "2026-04-22" }),
    ];
    const classify = vi.fn(() => "shared" as const);
    renderHook(() => useTapeChartLayout(reservations, ROOMS, "2026-04-20", "2026-04-27", classify));
    expect(classify).toHaveBeenCalledTimes(1);
    expect(classify).toHaveBeenCalledWith(reservations[0], reservations[1]);
  });

  it("folds a mixed 3-deep stack worst-wins per bar", () => {
    const reservations = [
      buildReservation({ id: "a", start: "2026-04-20", end: "2026-04-25" }),
      buildReservation({ id: "b", start: "2026-04-21", end: "2026-04-24" }),
      buildReservation({ id: "c", start: "2026-04-22", end: "2026-04-26" }),
    ];
    const classify = vi.fn((x: TapeChartReservation, y: TapeChartReservation) =>
      x.id === "a" && y.id === "b" ? ("conflict" as const) : ("shared" as const)
    );
    const { result } = renderHook(() =>
      useTapeChartLayout(reservations, ROOMS, "2026-04-20", "2026-04-27", classify)
    );
    const byId = new Map(result.current.barsByRoom.get("r1")!.map((b) => [b.reservation.id, b]));
    expect(byId.get("a")!.overlap).toBe("conflict");
    expect(byId.get("b")!.overlap).toBe("conflict");
    expect(byId.get("c")!.overlap).toBe("shared");
    expect(result.current.laneCountByRoom.get("r1")).toBe(3);
    expect(classify).toHaveBeenCalledTimes(3);
  });

  it("never passes cancelled or no-show reservations to classifyOverlap", () => {
    const reservations = [
      buildReservation({ id: "a", start: "2026-04-20", end: "2026-04-24" }),
      buildReservation({ id: "x", start: "2026-04-20", end: "2026-04-24", status: "cancelled" }),
      buildReservation({ id: "y", start: "2026-04-20", end: "2026-04-24", status: "noShow" }),
    ];
    const classify = vi.fn(() => "conflict" as const);
    const { result } = renderHook(() =>
      useTapeChartLayout(reservations, ROOMS, "2026-04-20", "2026-04-27", classify)
    );
    expect(classify).not.toHaveBeenCalled();
    const bars = result.current.barsByRoom.get("r1")!;
    expect(bars).toHaveLength(1);
    expect(bars[0]!.overlap).toBeUndefined();
  });

  it("computes daily counts for arrivals, departures, and in-house", () => {
    const reservations = [
      buildReservation({ id: "a", start: "2026-04-20", end: "2026-04-23" }),
      buildReservation({ id: "b", roomId: "r2", start: "2026-04-21", end: "2026-04-24" }),
    ];
    const { result } = renderHook(() =>
      useTapeChartLayout(reservations, ROOMS, "2026-04-20", "2026-04-25")
    );
    const day0 = result.current.dailyCounts[0]!; // Apr 20
    expect(day0.arrivals).toBe(1);
    expect(day0.inHouse).toBe(1);
    const day2 = result.current.dailyCounts[2]!; // Apr 22
    expect(day2.departures).toBe(1); // res 'a' ends exclusively on Apr 23 so Apr 22 is last night
    expect(day2.inHouse).toBe(2);
  });
});

describe("applyReservationEvent", () => {
  it("adds a newly-created reservation", () => {
    const prev: TapeChartReservation[] = [];
    const next = applyReservationEvent(prev, {
      type: "created",
      reservation: buildReservation({ id: "new" }),
    });
    expect(next).toHaveLength(1);
    expect(next[0]!.id).toBe("new");
  });

  it("replaces a reservation on update", () => {
    const initial = buildReservation({ id: "x", guestName: "Old" });
    const updated = buildReservation({ id: "x", guestName: "New" });
    const next = applyReservationEvent([initial], { type: "updated", reservation: updated });
    expect(next).toHaveLength(1);
    expect(next[0]!.guestName).toBe("New");
  });

  it("removes a reservation on cancel", () => {
    const prev = [buildReservation({ id: "x" }), buildReservation({ id: "y" })];
    const next = applyReservationEvent(prev, { type: "cancelled", id: "x" });
    expect(next).toHaveLength(1);
    expect(next[0]!.id).toBe("y");
  });
});

describe("mergeStrings", () => {
  it("returns defaults when no overrides given", () => {
    const s = mergeStrings();
    expect(s.regionLabel).toBe("Reservations tape chart");
    expect(s.statusLabels.confirmed).toBe("Confirmed");
  });

  it("merges partial string overrides while keeping defaults for untouched keys", () => {
    const s = mergeStrings({ regionLabel: "Custom region" });
    expect(s.regionLabel).toBe("Custom region");
    expect(s.arrivalsLabel).toBe("Arrivals");
  });

  it("deep-merges statusLabels while retaining other defaults", () => {
    const s = mergeStrings({ statusLabels: { confirmed: "OK" } });
    expect(s.statusLabels.confirmed).toBe("OK");
    expect(s.statusLabels.cancelled).toBe("Cancelled");
  });

  it("uses custom nightsLabel when provided", () => {
    const s = mergeStrings({ nightsLabel: (n) => `${n}泊` });
    expect(s.nightsLabel(2)).toBe("2泊");
  });
});

describe("<TapeChart /> rendering", () => {
  const BASE = {
    reservations: [buildReservation({ start: "2026-04-22", end: "2026-04-25" })],
    rooms: ROOMS,
    startDate: "2026-04-20",
    endDate: "2026-04-27",
  };

  it("renders the region label as the landmark", () => {
    render(<TapeChart {...BASE} />);
    expect(screen.getByRole("region", { name: /reservations tape chart/i })).toBeInTheDocument();
  });

  it("makes the horizontally scrolling grid keyboard-reachable (axe scrollable-region-focusable)", () => {
    render(<TapeChart {...BASE} />);
    // A bar in the tab order is the scrollable region's keyboard access. The grid
    // container stays a tab stop only when it has no bar to focus.
    expect(screen.getByRole("button", { name: /Jane Doe/ })).toHaveAttribute("tabindex", "0");
    // role=grid has to stay focusable (jsx-a11y) without becoming a second tab stop.
    expect(screen.getByRole("grid", { name: /reservations tape chart/i })).toHaveAttribute(
      "tabindex",
      "-1"
    );
  });

  it("keeps a barless grid in the tab order so the empty scroller stays keyboard-reachable", () => {
    render(<TapeChart {...BASE} reservations={[]} />);
    expect(screen.getByRole("grid", { name: /reservations tape chart/i })).toHaveAttribute(
      "tabindex",
      "0"
    );
    expect(screen.queryByRole("button", { name: /Jane Doe/ })).not.toBeInTheDocument();
  });

  // Day headers render the YYYY-MM-DD calendar day. Pinning timeZone="UTC"
  // still has to produce that day (#4450): timeZone chooses which day is
  // "today", and must not move the label onto the previous evening.
  it("renders a deterministic UTC day header regardless of host timezone", () => {
    render(<TapeChart {...BASE} startDate="2026-01-15" endDate="2026-01-17" timeZone="UTC" />);
    const header = screen.getByRole("columnheader", {
      name: /Thursday, January 15, 2026/i,
    });
    expect(header).toHaveTextContent("Thu");
    expect(header).toHaveTextContent("15");
  });

  it("labels a day header with its calendar date in America/Los_Angeles", () => {
    render(
      <TapeChart
        {...BASE}
        startDate="2026-11-04"
        endDate="2026-11-06"
        timeZone="America/Los_Angeles"
      />
    );
    const header = screen.getByRole("columnheader", {
      name: /Wednesday, November 4, 2026/i,
    });
    expect(header).toHaveTextContent("Wed");
    expect(header).toHaveTextContent("04");
  });

  it("speaks singular arrival and departure words when a day has a count of 1", () => {
    render(
      <TapeChart
        reservations={[buildReservation({ start: "2026-04-22", end: "2026-04-23" })]}
        rooms={ROOMS}
        startDate="2026-04-20"
        endDate="2026-04-27"
        timeZone="UTC"
      />
    );
    const header = screen.getByRole("columnheader", {
      name: /Wednesday, April 22, 2026/i,
    });
    expect(header).toHaveAccessibleName(/\b1 arrival\b/);
    expect(header).toHaveAccessibleName(/\b1 departure\b/);
    expect(header.getAttribute("aria-label")).not.toMatch(/\b1 arrivals\b/);
    expect(header.getAttribute("aria-label")).not.toMatch(/\b1 departures\b/);
  });

  it("speaks plural arrival and departure words when a day has a count other than 1", () => {
    render(
      <TapeChart
        reservations={[
          buildReservation({ id: "a", start: "2026-04-22", end: "2026-04-24" }),
          buildReservation({
            id: "b",
            roomId: "r2",
            start: "2026-04-22",
            end: "2026-04-24",
          }),
        ]}
        rooms={ROOMS}
        startDate="2026-04-20"
        endDate="2026-04-27"
        timeZone="UTC"
      />
    );
    const arrivalDay = screen.getByRole("columnheader", {
      name: /Wednesday, April 22, 2026/i,
    });
    expect(arrivalDay).toHaveAccessibleName(/2 arrivals/);
    expect(arrivalDay).toHaveAccessibleName(/0 departures/);

    const departureDay = screen.getByRole("columnheader", {
      name: /Thursday, April 23, 2026/i,
    });
    expect(departureDay).toHaveAccessibleName(/0 arrivals/);
    expect(departureDay).toHaveAccessibleName(/2 departures/);
  });

  it("names a bar with the reservation's civil dates in America/Los_Angeles", () => {
    render(
      <TapeChart
        reservations={[
          buildReservation({
            start: "2026-11-03",
            end: "2026-11-05",
            guestName: "Priya García",
          }),
        ]}
        rooms={ROOMS}
        startDate="2026-10-29"
        endDate="2026-11-12"
        timeZone="America/Los_Angeles"
      />
    );
    const label = screen.getByRole("button", { name: /Priya García/ }).getAttribute("aria-label");
    expect(label).toContain("November 3, 2026");
    expect(label).toContain("November 5, 2026");
    expect(label).not.toContain("November 2, 2026");
    expect(label).not.toContain("November 4, 2026");
  });

  it("switches an uncontrolled chart to the list and updates the radio", async () => {
    const user = userEvent.setup();
    render(<TapeChart {...BASE} />);
    expect(screen.getByRole("radio", { name: "Grid" })).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("radio", { name: "List" }));
    expect(screen.getByRole("radio", { name: "List" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Grid" })).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Jane Doe/ }).length).toBeGreaterThan(0);
  });

  it("switches an uncontrolled chart to the list with ArrowRight", async () => {
    const user = userEvent.setup();
    render(<TapeChart {...BASE} />);
    screen.getByRole("radio", { name: "Grid" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("radio", { name: "List" })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  });

  it("renders an empty state when no rooms are provided", () => {
    render(<TapeChart {...BASE} rooms={[]} />);
    expect(screen.getByText(/no rooms configured/i)).toBeInTheDocument();
  });

  it("renders an error banner when error prop is set", () => {
    render(<TapeChart {...BASE} error={new Error("boom")} />);
    expect(screen.getByText(/couldn't load reservations/i)).toBeInTheDocument();
    expect(screen.getByText(/boom/i)).toBeInTheDocument();
  });

  it("calls onReservationClick when a bar is activated", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<TapeChart {...BASE} onReservationClick={onClick} />);
    const bar = screen
      .getAllByRole("button")
      .find((b) => b.getAttribute("aria-label")?.includes("Jane Doe"));
    expect(bar).toBeDefined();
    await user.click(bar!);
    expect(onClick).toHaveBeenCalled();
    expect(onClick.mock.calls[0]![0]!.guestName).toBe("Jane Doe");
  });

  const OVERLAPPING = {
    rooms: ROOMS,
    startDate: "2026-04-20",
    endDate: "2026-04-27",
    reservations: [
      buildReservation({
        id: "a",
        start: "2026-04-20",
        end: "2026-04-24",
        guestName: "Ines Duarte",
      }),
      buildReservation({
        id: "b",
        start: "2026-04-22",
        end: "2026-04-26",
        guestName: "Kofi Mensah",
      }),
      buildReservation({
        id: "c",
        roomId: "r2",
        start: "2026-04-21",
        end: "2026-04-23",
        guestName: "Leila Haddad",
      }),
    ],
  };

  it("renders overlapping bars in distinct lanes with a conflict marker by default", () => {
    render(<TapeChart {...OVERLAPPING} />);
    const a = screen.getByRole("button", { name: /Ines Duarte/ });
    const b = screen.getByRole("button", { name: /Kofi Mensah/ });
    const c = screen.getByRole("button", { name: /Leila Haddad/ });

    expect(a).toHaveAttribute("data-lane", "0");
    expect(b).toHaveAttribute("data-lane", "1");
    expect(b.getAttribute("style")).toMatch(/--tapechart-bar-lane:\s*1\b/);
    expect(a).toHaveAttribute("data-overlap", "conflict");
    expect(b).toHaveAttribute("data-overlap", "conflict");
    expect(c).not.toHaveAttribute("data-overlap");
    expect(c).toHaveAttribute("data-lane", "0");

    const row101 = screen.getByRole("row", { name: "101" });
    expect(row101).toHaveAttribute("data-lane-count", "2");
    expect(row101.getAttribute("style")).toMatch(/--tapechart-lane-count:\s*2\b/);
    expect(screen.getByRole("row", { name: "102" })).toHaveAttribute("data-lane-count", "1");

    expect(a.getAttribute("aria-label")).toContain("Double-booked");
    expect(a.querySelector(".overlapGlyph")).not.toBeNull();
    expect(c.querySelector(".overlapGlyph")).toBeNull();
  });

  it("stacks shared overlaps without the conflict marker", () => {
    render(<TapeChart {...OVERLAPPING} classifyOverlap={() => "shared"} />);
    const a = screen.getByRole("button", { name: /Ines Duarte/ });
    const b = screen.getByRole("button", { name: /Kofi Mensah/ });
    expect(a).toHaveAttribute("data-overlap", "shared");
    expect(b).toHaveAttribute("data-overlap", "shared");
    expect(a.getAttribute("aria-label")).toContain("Shared occupancy");
    expect(a).toHaveAttribute("data-lane", "0");
    expect(b).toHaveAttribute("data-lane", "1");
    const region = screen.getByRole("region", { name: /reservations tape chart/i });
    expect(region.querySelector(".overlapGlyph")).toBeNull();
  });

  it("calls onReservationClick with each overlapping bar's own reservation", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<TapeChart {...OVERLAPPING} onReservationClick={onClick} />);
    await user.click(screen.getByRole("button", { name: /Ines Duarte/ }));
    expect(onClick.mock.lastCall![0]!.id).toBe("a");
    await user.click(screen.getByRole("button", { name: /Kofi Mensah/ }));
    expect(onClick.mock.lastCall![0]!.id).toBe("b");
  });

  it("renders a non-overlapping room at one lane with no overlap attribute", () => {
    render(<TapeChart {...BASE} />);
    const bar = screen.getByRole("button", { name: /Jane Doe/ });
    expect(bar).toHaveAttribute("data-lane", "0");
    expect(bar).not.toHaveAttribute("data-overlap");
    expect(screen.getByRole("row", { name: "101" })).toHaveAttribute("data-lane-count", "1");
  });

  it("respects custom strings for locale overrides", () => {
    render(
      <TapeChart
        {...BASE}
        strings={{
          regionLabel: "予約テープチャート",
          roomsColumnLabel: "部屋",
        }}
      />
    );
    expect(screen.getByRole("region", { name: /予約テープチャート/i })).toBeInTheDocument();
  });
});

// WCAG 2.5.3 / axe label-content-name-mismatch: a bar's accessible name must
// contain the text it shows (title + price), not only describe it.
describe("TapeChart grid width", () => {
  it("sizes the grid to its dated columns so a wider card cannot paint headerless ones", () => {
    const css = readFileSync(
      join(process.cwd(), "src/components/TapeChart/TapeChart.module.css"),
      "utf8"
    );
    const block = css.match(/\.gridBody \{[^}]+\}/)?.[0] ?? "";
    expect(block).toMatch(/inline-size:\s*calc\(/);
    expect(block).not.toMatch(/min-inline-size/);
    const row = css.match(/\.row \{[^}]+\}/)?.[0] ?? "";
    expect(row).toContain("var(--tapechart-day-count");
    expect(row).not.toContain("1fr");
  });
});

describe("<TapeChart /> bar accessible name", () => {
  it("contains the bar's visible text, including the price", () => {
    render(
      <TapeChart
        reservations={[
          buildReservation({ ratePerNight: 100, currency: "USD" }),
          buildReservation({
            id: "res-2",
            roomId: "r2",
            guestName: undefined,
            blockedReason: "Maintenance",
            status: "tentative",
          }),
        ]}
        rooms={ROOMS}
        startDate="2026-04-20"
        endDate="2026-04-27"
      />
    );
    const bars = document.querySelectorAll("button[data-status]");
    expect(bars.length).toBe(2);
    for (const bar of bars) {
      const visible = Array.from(bar.querySelectorAll("span"))
        .map((s) => s.textContent)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      expect(visible).not.toBe("");
      expect(bar.getAttribute("aria-label")).toContain(visible);
    }
  });
});

describe("<TapeChart /> roving tabindex", () => {
  const ROOMS_THREE: TapeChartRoom[] = [
    { id: "r1", name: "101" },
    { id: "r2", name: "102" },
    { id: "r3", name: "103" },
  ];

  // Room 102 is empty so ArrowDown must skip it. Bars in 101 are ordered by start.
  const CHART = {
    rooms: ROOMS_THREE,
    startDate: "2026-04-20",
    endDate: "2026-04-27",
    reservations: [
      buildReservation({
        id: "a",
        roomId: "r1",
        start: "2026-04-20",
        end: "2026-04-22",
        guestName: "Ines Duarte",
      }),
      buildReservation({
        id: "b",
        roomId: "r1",
        start: "2026-04-23",
        end: "2026-04-26",
        guestName: "Kofi Mensah",
      }),
      buildReservation({
        id: "c",
        roomId: "r3",
        start: "2026-04-21",
        end: "2026-04-24",
        guestName: "Leila Haddad",
      }),
    ],
  };

  function chartBars() {
    return {
      ines: screen.getByRole("button", { name: /Ines Duarte/ }),
      kofi: screen.getByRole("button", { name: /Kofi Mensah/ }),
      leila: screen.getByRole("button", { name: /Leila Haddad/ }),
    };
  }

  it("gives exactly one bar tabindex 0, the first in reading order", () => {
    render(<TapeChart {...CHART} />);
    const { ines, kofi, leila } = chartBars();
    expect(ines).toHaveAttribute("tabindex", "0");
    expect(kofi).toHaveAttribute("tabindex", "-1");
    expect(leila).toHaveAttribute("tabindex", "-1");
  });

  it("uses the selected reservation as the tab stop", () => {
    render(<TapeChart {...CHART} selectedReservationId="c" />);
    const { ines, leila } = chartBars();
    expect(leila).toHaveAttribute("tabindex", "0");
    expect(ines).toHaveAttribute("tabindex", "-1");
  });

  it("moves focus to the next bar in the row on ArrowRight without selecting it", () => {
    const onClick = vi.fn();
    render(<TapeChart {...CHART} onReservationClick={onClick} />);
    const { ines, kofi } = chartBars();
    ines.focus();
    expect(fireEvent.keyDown(ines, { key: "ArrowRight" })).toBe(false);

    expect(kofi).toHaveFocus();
    expect(kofi).toHaveAttribute("tabindex", "0");
    expect(ines).toHaveAttribute("tabindex", "-1");
    expect(onClick).not.toHaveBeenCalled();
  });

  it("moves focus back with ArrowLeft and clamps at the first bar of the row", () => {
    render(<TapeChart {...CHART} />);
    const { ines, kofi } = chartBars();
    kofi.focus();
    fireEvent.keyDown(kofi, { key: "ArrowLeft" });
    expect(ines).toHaveFocus();

    fireEvent.keyDown(ines, { key: "ArrowLeft" });
    expect(ines).toHaveFocus();
  });

  it("moves focus to the next occupied row on ArrowDown, skipping empty rooms", () => {
    render(<TapeChart {...CHART} />);
    const { kofi, leila } = chartBars();
    kofi.focus();
    fireEvent.keyDown(kofi, { key: "ArrowDown" });
    expect(leila).toHaveFocus();
    expect(leila).toHaveAttribute("tabindex", "0");
  });

  it("moves focus to the closest bar in the previous row on ArrowUp", () => {
    render(<TapeChart {...CHART} />);
    // Leila starts Apr 21 (offset 1). Ines is offset 0 (distance 1); Kofi is offset 3.
    const { ines, leila } = chartBars();
    leila.focus();
    fireEvent.keyDown(leila, { key: "ArrowUp" });
    expect(ines).toHaveFocus();
  });

  it("opens the bar reached by the arrow keys on Enter and Space", () => {
    const onClick = vi.fn();
    render(<TapeChart {...CHART} onReservationClick={onClick} />);
    const { ines, kofi } = chartBars();
    ines.focus();
    fireEvent.keyDown(ines, { key: "ArrowRight" });
    expect(kofi).toHaveFocus();

    fireEvent.keyDown(kofi, { key: "Enter" });
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenCalledWith(
      expect.objectContaining({ id: "b", guestName: "Kofi Mensah" })
    );

    fireEvent.keyDown(kofi, { key: " " });
    expect(onClick).toHaveBeenCalledTimes(2);
    expect(onClick).toHaveBeenLastCalledWith(expect.objectContaining({ id: "b" }));
  });

  it("keeps the selection on the clicked bar while arrows only move focus", () => {
    render(<TapeChart {...CHART} selectedReservationId="c" />);
    const { ines, leila } = chartBars();
    expect(leila).toHaveAttribute("aria-pressed", "true");
    leila.focus();
    fireEvent.keyDown(leila, { key: "ArrowUp" });
    expect(ines).toHaveFocus();
    expect(leila).toHaveAttribute("aria-pressed", "true");
    expect(ines).toHaveAttribute("aria-pressed", "false");
  });
});
