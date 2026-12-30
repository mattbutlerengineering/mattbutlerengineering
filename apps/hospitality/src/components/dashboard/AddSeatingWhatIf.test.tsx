import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import type { LostDemand, LostDemandWhatIf } from "@mbe/types";
import { AddSeatingWhatIf } from "./AddSeatingWhatIf.js";
import { nextDateForWeekday } from "./seating-draft-date.js";
import { useLostDemandWhatIf } from "../../hooks/useLostDemandWhatIf.js";

vi.mock("../../hooks/useLostDemandWhatIf.js", () => ({ useLostDemandWhatIf: vi.fn() }));

const role = vi.hoisted(() => ({ isManager: true }));
vi.mock("../../hooks/useIsManager.js", () => ({ useIsManager: () => role.isManager }));

// 2026-11-01 is a Sunday: the window holds four Fridays and four Saturdays.
const demand: LostDemand = {
  venueId: "v1",
  from: "2026-11-01",
  to: "2026-11-28",
  total: 15,
  cells: [
    { weekday: 5, hour: 21, searches: 8 },
    { weekday: 6, hour: 20, searches: 4 },
  ],
  anyTime: [{ weekday: 0, searches: 3 }],
};

const answer: LostDemandWhatIf = {
  venueId: "v1",
  from: "2026-11-01",
  to: "2026-11-28",
  weekday: 5,
  minute: 21 * 60,
  outcome: "estimated",
  searches: 8,
  windowStart: 20 * 60 + 30,
  windowEnd: 21 * 60 + 30,
  minParty: null,
  maxParty: null,
  anyTimeSearches: 0,
  nights: 4,
  perNight: 2,
};

function respond(over: Partial<LostDemandWhatIf>) {
  vi.mocked(useLostDemandWhatIf).mockReturnValue({
    data: { ...answer, ...over },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  });
}

describe("AddSeatingWhatIf", () => {
  beforeEach(() => {
    vi.mocked(useLostDemandWhatIf).mockReset();
    role.isManager = true;
    respond({});
  });

  it("asks the server about the busiest slot at once, labelled as an estimate", () => {
    render(<AddSeatingWhatIf venueId="v1" demand={demand} />);

    expect(useLostDemandWhatIf).toHaveBeenCalledWith({
      venueId: "v1",
      weekday: 5,
      time: "21:00",
    });
    expect(screen.getByRole("combobox", { name: /day/i })).toHaveTextContent(/friday/i);
    expect(screen.getByText(/^Estimate: about 8 searches/)).toBeInTheDocument();
    expect(screen.getByText(/not a forecast/i)).toBeInTheDocument();
  });

  it("asks again when the day changes", async () => {
    // jsdom has no layout; the listbox scrolls the active option into view.
    Element.prototype.scrollIntoView = () => undefined;
    render(<AddSeatingWhatIf venueId="v1" demand={demand} />);

    await userEvent.click(screen.getByRole("combobox", { name: /day/i }));
    await userEvent.click(await screen.findByRole("option", { name: /saturday/i }));

    expect(useLostDemandWhatIf).toHaveBeenLastCalledWith({
      venueId: "v1",
      weekday: 6,
      time: "21:00",
    });
  });

  it("says nothing was caught, without a number, when the estimate is zero", () => {
    respond({ searches: 0, perNight: 0 });
    render(<AddSeatingWhatIf venueId="v1" demand={demand} />);

    expect(screen.getByText(/no turned-away searches/i)).toBeInTheDocument();
  });

  it("shows whole-day misses apart from the estimate", () => {
    respond({ anyTimeSearches: 5 });
    render(<AddSeatingWhatIf venueId="v1" demand={demand} />);

    expect(screen.getByText(/5 more searches on a Friday named no time/)).toBeInTheDocument();
  });

  it.each([
    ["closed", /no service on Friday/],
    ["already_offered", /already bookable on a Friday/],
    ["blocked", /run into another service or break a rule/],
  ] as const)("shows a plain sentence and no number when %s", (outcome, sentence) => {
    respond({ outcome, searches: 0, anyTimeSearches: 4 });
    render(<AddSeatingWhatIf venueId="v1" demand={demand} />);

    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(screen.queryByText(/^Estimate:/)).toBeNull();
    expect(screen.queryByText(/named no time/)).toBeNull();
    expect(screen.queryByRole("button", { name: /apply this seating/i })).toBeNull();
  });

  it("computes the next upcoming date for a weekday", () => {
    // 2026-11-01 is Sunday (0). Its own weekday is a week off: the estimate starts tomorrow too.
    expect(nextDateForWeekday(5, "2026-11-01")).toBe("2026-11-06");
    expect(nextDateForWeekday(0, "2026-11-01")).toBe("2026-11-08");
    expect(nextDateForWeekday(6, "2026-11-06")).toBe("2026-11-07");
  });

  it("wires a 1-click Apply this seating CTA calling onApplySeating with the seating draft (#12873)", async () => {
    const onApplySeating = vi.fn();
    render(<AddSeatingWhatIf venueId="v1" demand={demand} onApplySeating={onApplySeating} />);

    const btn = screen.getByRole("button", { name: /apply this seating/i });
    await userEvent.click(btn);
    expect(onApplySeating).toHaveBeenCalledWith(
      expect.objectContaining({
        weekday: 5,
        minute: 21 * 60,
        time: "21:00",
        date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      })
    );
  });

  it("asks the Exceptions page for the date and time when inside a Router (#14943)", async () => {
    const router = createMemoryRouter(
      [
        { path: "/", element: <AddSeatingWhatIf venueId="v1" demand={demand} /> },
        { path: "/availability/exceptions", element: <div data-testid="exceptions-dest" /> },
      ],
      { initialEntries: ["/"] }
    );
    render(<RouterProvider router={router} />);

    await userEvent.click(screen.getByRole("button", { name: /apply this seating/i }));
    expect(await screen.findByTestId("exceptions-dest")).toBeInTheDocument();
    const asked = new URLSearchParams(router.state.location.search);
    expect(asked.get("seatingDate")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(asked.get("seatingTime")).toBe("21:00");
  });

  it("does not offer a Host hours they cannot change (#14943)", () => {
    role.isManager = false;
    render(<AddSeatingWhatIf venueId="v1" demand={demand} onApplySeating={vi.fn()} />);

    expect(screen.getByText(/^Estimate:/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /apply this seating/i })).toBeNull();
  });

  it("shows a skeleton while the answer loads", () => {
    vi.mocked(useLostDemandWhatIf).mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    });
    render(<AddSeatingWhatIf venueId="v1" demand={demand} />);

    expect(screen.queryByText(/^Estimate:/)).toBeNull();
    expect(screen.getByRole("combobox", { name: /day/i })).toBeInTheDocument();
  });

  it("offers a retry when the estimate fails", async () => {
    const refetch = vi.fn().mockResolvedValue({ error: null });
    vi.mocked(useLostDemandWhatIf).mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("boom"),
      refetch,
    });
    render(<AddSeatingWhatIf venueId="v1" demand={demand} />);

    expect(screen.getByText(/couldn't estimate this seating/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /retry|try again/i }));
    expect(refetch).toHaveBeenCalled();
  });

  it("keeps the estimate on screen when a later refresh fails (#14862)", () => {
    vi.mocked(useLostDemandWhatIf).mockReturnValue({
      data: answer,
      isLoading: false,
      error: new Error("boom"),
      refetch: vi.fn(),
    });
    render(<AddSeatingWhatIf venueId="v1" demand={demand} />);

    expect(screen.getByText(/^Estimate:/)).toBeInTheDocument();
    expect(screen.queryByText(/couldn't estimate this seating/i)).toBeNull();
  });

  it("renders nothing, and asks nothing, without timed demand or a venue", () => {
    const first = render(<AddSeatingWhatIf venueId="v1" demand={{ ...demand, cells: [] }} />);
    expect(first.container).toBeEmptyDOMElement();
    const second = render(<AddSeatingWhatIf venueId="v1" demand={undefined} />);
    expect(second.container).toBeEmptyDOMElement();
    const third = render(<AddSeatingWhatIf venueId={null} demand={demand} />);
    expect(third.container).toBeEmptyDOMElement();
    expect(useLostDemandWhatIf).not.toHaveBeenCalled();
  });
});
