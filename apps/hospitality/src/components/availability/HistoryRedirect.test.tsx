import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { HistoryRedirect } from "./HistoryRedirect.js";

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: "venue-1" }),
}));

function Where() {
  const { pathname, search } = useLocation();
  return <output>{`${pathname}${search}`}</output>;
}

it("opens an old History link on this venue's availability changes in Activity", () => {
  render(
    <MemoryRouter initialEntries={["/availability/history"]}>
      <Routes>
        <Route path="/availability/history" element={<HistoryRedirect />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "/activity?category=availability&preset=all&venue=venue-1"
  );
});
