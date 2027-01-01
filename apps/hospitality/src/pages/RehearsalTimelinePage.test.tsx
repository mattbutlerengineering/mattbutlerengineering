import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import { RehearsalTimelinePage } from "./RehearsalTimelinePage.js";

const refetch = vi.fn();

vi.mock("../contexts/VenueContext.js", () => ({ useVenue: () => ({ selectedVenueId: "v1" }) }));
const state = vi.hoisted(() => ({ tables: {} as Record<string, unknown>, isHost: false }));
vi.mock("../hooks/useTables.js", () => ({ useTables: () => state.tables }));
vi.mock("../hooks/useIsManager.js", () => ({ useIsHost: () => state.isHost }));

it("says the tables could not be read, and tries again (#14708)", () => {
  state.tables = {
    data: undefined,
    isLoading: false,
    error: new TypeError("Failed to fetch"),
    refetch,
  };
  render(
    <MemoryRouter>
      <RehearsalTimelinePage />
    </MemoryRouter>
  );
  expect(screen.getByRole("alert")).toHaveTextContent(/Can't reach/);
  fireEvent.click(screen.getByRole("button", { name: /retry/i }));
  expect(refetch).toHaveBeenCalledTimes(1);
});

it.each([
  [false, "Floor plans"],
  [true, null],
])(
  "with no tables, links to the floor plans unless a host is looking: %s (#14937)",
  (host, link) => {
    state.isHost = host;
    state.tables = { data: [], isLoading: false, error: null, refetch };
    render(
      <MemoryRouter>
        <RehearsalTimelinePage />
      </MemoryRouter>
    );
    expect(screen.queryByRole("link")?.textContent ?? null).toBe(link);
    expect(screen.queryByText(/Ask a manager/) !== null).toBe(host);
  }
);
