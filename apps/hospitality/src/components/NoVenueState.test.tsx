import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { NoVenueState } from "./NoVenueState.js";

describe("NoVenueState", () => {
  it("shows the caller's translated message as an empty state", () => {
    render(<NoVenueState message="Select a venue to see its guests." />);
    expect(screen.getByText("Select a venue to see its guests.")).toBeInTheDocument();
  });

  it("announces politely without stealing focus", () => {
    render(<NoVenueState message="Choose a venue." />);
    expect(screen.getByRole("status")).toHaveTextContent("Choose a venue.");
  });
});
