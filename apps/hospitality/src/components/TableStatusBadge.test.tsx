import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { TableStatusBadge } from "./TableStatusBadge.js";

describe("TableStatusBadge", () => {
  it.each([
    ["AVAILABLE", "Available", "success"],
    ["OCCUPIED", "Seated", "error"],
    ["DIRTY", "Needs bussing", "warning"],
    ["READY", "Ready", "neutral"],
  ] as const)("shows %s in the floor plan's word and tone", (status, word, tone) => {
    render(<TableStatusBadge status={status} />);
    expect(screen.getByText(word).closest('[class*="badge"]')?.className).toContain(tone);
  });
});
