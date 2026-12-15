import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Table } from "@mbe/types";
import type { PresenceMarker } from "@mbe/types";
import { PresenceOverlay, PRESENCE_PALETTE } from "./PresenceOverlay.js";

const table = (id: string, x: number, y: number): Table =>
  ({
    id,
    tableNumber: id.toUpperCase(),
    name: id,
    isActive: true,
    shapeMetadata: { x, y, shape: "rectangle", width: 80, height: 60 },
  }) as unknown as Table;

const marker = (userId: string, name: string | null, colorIndex = 0): PresenceMarker => ({
  userId,
  name,
  colorIndex,
  focus: { kind: "table", id: "t12" },
  action: "viewing",
});

const tables = [table("t12", 200, 100), table("t13", 400, 100)];

describe("PresenceOverlay", () => {
  it("draws a ring and initials chip on the focused table and nowhere else", () => {
    const presence = new Map([["t12", [marker("u1", "Maya Lopez")]]]);
    const { container } = render(<PresenceOverlay tables={tables} scale={1} presence={presence} />);
    const rings = container.querySelectorAll("[data-presence-ring]");
    expect(rings).toHaveLength(1);
    expect((rings[0] as HTMLElement).dataset.presenceRing).toBe("t12");
    const chip = screen.getByRole("img", { name: "Maya Lopez" });
    expect(chip.textContent).toContain("ML");
  });

  it("renders nothing for an empty map", () => {
    const { container } = render(
      <PresenceOverlay tables={tables} scale={1} presence={new Map()} />
    );
    expect(container.querySelectorAll("[data-presence-ring]")).toHaveLength(0);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("drops markers for a table id that is not in the plan", () => {
    const presence = new Map([["gone", [marker("u1", "Maya Lopez")]]]);
    const { container } = render(<PresenceOverlay tables={tables} scale={1} presence={presence} />);
    expect(container.querySelectorAll("[data-presence-ring]")).toHaveLength(0);
  });

  it("falls back to a translated name when name is null", () => {
    const presence = new Map([["t12", [marker("u1", null)]]]);
    render(<PresenceOverlay tables={tables} scale={1} presence={presence} />);
    expect(screen.getByRole("img", { name: "A coworker" })).toBeTruthy();
  });

  it("stacks two chips on one table", () => {
    const presence = new Map([
      ["t12", [marker("u1", "Maya Lopez", 0), marker("u2", "Sam Reed", 1)]],
    ]);
    render(<PresenceOverlay tables={tables} scale={1} presence={presence} />);
    expect(screen.getAllByRole("img")).toHaveLength(2);
  });

  it("collapses three or more into one chip plus a +N count", () => {
    const presence = new Map([
      ["t12", [marker("u1", "Maya Lopez"), marker("u2", "Sam Reed"), marker("u3", "Kai Moon")]],
    ]);
    render(<PresenceOverlay tables={tables} scale={1} presence={presence} />);
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.getByText("+2")).toBeTruthy();
  });

  it("indexes a six-colour token palette and wraps out-of-range indexes", () => {
    expect(PRESENCE_PALETTE).toHaveLength(6);
    for (const colour of PRESENCE_PALETTE) expect(colour).toMatch(/^var\(--rialto-/);
    const presence = new Map([["t12", [marker("u1", "Maya Lopez", 7)]]]);
    const { container } = render(<PresenceOverlay tables={tables} scale={1} presence={presence} />);
    const ring = container.querySelector("[data-presence-ring]") as HTMLElement;
    expect(ring.style.getPropertyValue("--presence-colour")).toBe(PRESENCE_PALETTE[1]);
  });
});
