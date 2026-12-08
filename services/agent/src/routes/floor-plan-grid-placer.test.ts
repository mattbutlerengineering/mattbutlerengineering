import { describe, it, expect } from "vitest";
import { placeOnGrid } from "./floor-plan-grid-placer.js";

const CANVAS = { width: 240, height: 200, gridSize: 20 };
const SIZE = { width: 60, height: 60 };

const at = (x: number, y: number) => ({ x, y, ...SIZE });

describe("placeOnGrid", () => {
  it("puts the first table of an empty plan in the top left cell", () => {
    // Centre coordinates, on the grid, with the whole footprint inside the canvas.
    expect(placeOnGrid(CANVAS, SIZE, [])).toEqual({ x: 40, y: 40 });
  });

  it("takes the next free cell to the right, one grid square clear of its neighbour", () => {
    expect(placeOnGrid(CANVAS, SIZE, [at(40, 40)])).toEqual({ x: 120, y: 40 });
  });

  it("wraps to the next row when the row is full", () => {
    expect(placeOnGrid(CANVAS, SIZE, [at(40, 40), at(120, 40), at(200, 40)])).toEqual({
      x: 40,
      y: 120,
    });
  });

  it("returns null when no cell is free", () => {
    expect(placeOnGrid({ width: 80, height: 80, gridSize: 20 }, SIZE, [at(40, 40)])).toBeNull();
  });

  it("returns null when the table is larger than the canvas", () => {
    expect(placeOnGrid({ width: 40, height: 40, gridSize: 20 }, SIZE, [])).toBeNull();
  });
});
