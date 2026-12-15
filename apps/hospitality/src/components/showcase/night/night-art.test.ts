import { describe, it, expect } from "vitest";
import { buildPaperStreet, type PaperShape } from "../paper-street.js";
import { BOOK_ROWS, nightArtState } from "./night-art.js";

function flatten(shapes: readonly PaperShape[]): PaperShape[] {
  return shapes.flatMap((shape) => [shape, ...flatten(shape.children ?? [])]);
}

const part = (state: ReturnType<typeof nightArtState>, name: string) =>
  buildPaperStreet(23, state ?? undefined)
    .flatMap((layer) => flatten(layer.shapes))
    .filter((shape) => shape.attrs["data-part"] === name);

describe("nightArtState", () => {
  it("sets the afternoon, prep and doors steps, and leaves later steps to later slices", () => {
    expect(nightArtState(0)).toEqual({ sun: "high", signLit: false, bookFill: 0 });
    expect(nightArtState(1)).toEqual({ sun: "high", signLit: false, bookFill: 0 });
    expect(nightArtState(2)).toEqual({ sun: "low", signLit: true, bookFill: 1 });
    expect(nightArtState(3)).toBeNull();
  });

  it("lights the sign only at the doors, and fills the book only from there", () => {
    const states = [0, 1, 2].map((i) => nightArtState(i));
    expect(states.filter((s) => s?.signLit)).toHaveLength(1);
    expect(states.map((s) => s?.bookFill)).toEqual([0, 0, 1]);
  });
});

describe("buildPaperStreet with a night state", () => {
  it("draws the same street as before when no state is given", () => {
    expect(buildPaperStreet(23, undefined)).toEqual(buildPaperStreet());
    expect(part(null, "sun")).toHaveLength(0);
  });

  it("puts the sun high in the afternoon, low at the doors, and nowhere once set", () => {
    const high = part(nightArtState(0), "sun")[0];
    const low = part(nightArtState(2), "sun")[0];
    expect(high).toBeDefined();
    expect(low).toBeDefined();
    expect(Number(low?.attrs["cy"])).toBeGreaterThan(Number(high?.attrs["cy"]));
    expect(part({ sun: "set", signLit: true, bookFill: 1 }, "sun")).toHaveLength(0);
  });

  it("fills the booking book row by row, the rows staggered for the scroll-in", () => {
    expect(part(nightArtState(0), "book-row")).toHaveLength(0);
    const rows = part(nightArtState(2), "book-row");
    expect(rows).toHaveLength(BOOK_ROWS);
    expect(rows.every((row) => row.motion === "fill")).toBe(true);
    expect(new Set(rows.map((row) => row.phase)).size).toBe(BOOK_ROWS);
    expect(part({ sun: "low", signLit: true, bookFill: 0.5 }, "book-row")).toHaveLength(
      BOOK_ROWS / 2
    );
  });

  it("always draws the empty book once the night state is on, so the fill has a page to land on", () => {
    expect(part(nightArtState(0), "book")).toHaveLength(1);
  });

  it("carries no colour of its own: every new shape names a tone", () => {
    const added = ["sun", "book", "book-row"].flatMap((name) => part(nightArtState(2), name));
    expect(added.length).toBeGreaterThan(0);
    for (const shape of added) {
      expect(shape.tone ?? shape.children?.[0]?.tone).toBeDefined();
      for (const key of ["fill", "stroke", "color", "style"])
        expect(shape.attrs[key] ?? "none").toBe("none");
    }
  });
});
