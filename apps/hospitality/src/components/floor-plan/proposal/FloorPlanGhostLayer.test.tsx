import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { FloorPlanProposal, Table } from "@mbe/types";
import { FloorPlanGhostLayer } from "./FloorPlanGhostLayer.js";
import { proposalGhosts } from "./proposal-ghosts.js";

const table = (id: string, name: string, x: number): Table =>
  ({
    id,
    name,
    capacity: 4,
    updatedAt: "v1",
    shapeMetadata: { x, y: 100, width: 80, height: 60, shape: "rectangle" },
  }) as unknown as Table;

const TABLES = [table("t1", "T1", 100), table("t2", "B4", 300), table("t3", "T7", 500)];

const target = (tableId: string) => ({ tableId, baseUpdatedAt: "v1" });

const PROPOSAL: FloorPlanProposal = {
  proposalId: "p1",
  floorPlanId: "fp1",
  rows: [
    {
      op: "add",
      name: "T21",
      seats: 2,
      shape: "circle",
      x: 40,
      y: 40,
      width: 70,
      height: 70,
    },
    { op: "update", ...target("t1"), seats: 2 },
    { op: "remove", ...target("t2") },
    { op: "remove", ...target("t3") },
  ],
  blocked: [{ tableId: "t3", tableName: "T7", reason: "has_upcoming", bookings: [] }],
};

const ALL = [0, 1, 2, 3];

function renderLayer(rows: number[] = ALL, highlighted: number | null = null) {
  const ghosts = proposalGhosts(PROPOSAL, TABLES, new Set(rows), highlighted);
  return render(
    <FloorPlanGhostLayer
      ghosts={ghosts}
      planWidth={800}
      planHeight={600}
      width={400}
      height={300}
    />
  );
}

const kinds = (container: HTMLElement) =>
  [...container.querySelectorAll("[data-ghost]")].map((g) => g.getAttribute("data-ghost"));

describe("FloorPlanGhostLayer", () => {
  it("draws a ghost for each kind of row, scaled to the plan", () => {
    const { container } = renderLayer();

    expect(kinds(container)).toEqual(["add", "change", "remove", "blocked"]);
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 800 600");
    expect(svg.getAttribute("width")).toBe("400");
    expect(svg.textContent).toContain("4 → 2");
    expect(svg.textContent).toContain("T21");
  });

  it("takes no pointer events and is hidden from assistive technology", () => {
    const { container } = renderLayer();

    expect(container.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
    const css = readFileSync(resolve(__dirname, "FloorPlanGhostLayer.module.css"), "utf8");
    expect(css).toMatch(/\.layer\s*\{[^}]*pointer-events:\s*none/);
  });

  it("leaves out unchecked rows, but always marks a blocked one", () => {
    const { container } = renderLayer([1]);

    expect(kinds(container)).toEqual(["change", "blocked"]);
  });

  it("marks the highlighted row, drawing it even when unchecked", () => {
    const { container } = renderLayer([], 2);

    expect(container.querySelector('[data-ghost="remove"]')!.getAttribute("data-highlighted")).toBe(
      "true"
    );
  });

  it("renders nothing with no ghosts", () => {
    const { container } = render(
      <FloorPlanGhostLayer ghosts={[]} planWidth={800} planHeight={600} width={400} height={300} />
    );

    expect(container.querySelector("svg")).toBeNull();
  });

  it("does not change the tables it was given", () => {
    const before = structuredClone(TABLES);

    renderLayer();

    expect(TABLES).toEqual(before);
  });
});
