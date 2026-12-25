import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { hospitalityToolSkeleton } from "./chatToolSkeleton.js";

describe("hospitalityToolSkeleton", () => {
  it.each([
    ["list_today_reservations", "tool-skeleton-reservations"],
    ["get_table_status", "tool-skeleton-tables"],
    ["search_guests", "tool-skeleton-guests"],
    ["list_waitlist", "tool-skeleton-waitlist"],
  ])("renders a shape-matched skeleton for %s", (toolName, testId) => {
    const node = hospitalityToolSkeleton(toolName);
    render(<>{node}</>);
    expect(screen.getByTestId(testId)).toBeInTheDocument();
  });

  it("returns undefined for unmapped tools so ChatPanel uses its default", () => {
    expect(hospitalityToolSkeleton("get_venue_settings")).toBeUndefined();
    expect(hospitalityToolSkeleton("create_reservation")).toBeUndefined();
  });
});
