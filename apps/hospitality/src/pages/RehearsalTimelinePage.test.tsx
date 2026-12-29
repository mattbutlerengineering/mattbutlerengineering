import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import { RehearsalTimelinePage } from "./RehearsalTimelinePage.js";

const refetch = vi.fn();

vi.mock("../contexts/VenueContext.js", () => ({ useVenue: () => ({ selectedVenueId: "v1" }) }));
vi.mock("../hooks/useTables.js", () => ({
  useTables: () => ({
    data: undefined,
    isLoading: false,
    error: new TypeError("Failed to fetch"),
    refetch,
  }),
}));

it("says the tables could not be read, and tries again (#14708)", () => {
  render(
    <MemoryRouter>
      <RehearsalTimelinePage />
    </MemoryRouter>
  );
  expect(screen.getByRole("alert")).toHaveTextContent(/Can't reach/);
  fireEvent.click(screen.getByRole("button", { name: /retry/i }));
  expect(refetch).toHaveBeenCalledTimes(1);
});
