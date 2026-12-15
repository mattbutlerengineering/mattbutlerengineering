import { describe, it, expect } from "vitest";
import { buildPaperStreet, type PaperShape } from "../paper-street.js";
import { BOOK_ROWS, TABLE_COUNT, nightArtState } from "./night-art.js";

function flatten(shapes: readonly PaperShape[]): PaperShape[] {
  return shapes.flatMap((shape) => [shape, ...flatten(shape.children ?? [])]);
}

const CALM = {
  rain: false,
  terraceBlocked: false,
  tableFill: 0,
  moon: false,
  stars: false,
  note: null,
} as const;

const part = (state: ReturnType<typeof nightArtState>, name: string) =>
  buildPaperStreet(23, state ?? undefined)
    .flatMap((layer) => flatten(layer.shapes))
    .filter((shape) => shape.attrs["data-part"] === name);

describe("nightArtState", () => {
  it("sets the afternoon, prep and doors steps, and returns null past the last step", () => {
    expect(nightArtState(0)).toEqual({ ...CALM, sun: "high", signLit: false, bookFill: 0 });
    expect(nightArtState(1)).toEqual({ ...CALM, sun: "high", signLit: false, bookFill: 0 });
    expect(nightArtState(2)).toEqual({ ...CALM, sun: "low", signLit: true, bookFill: 1 });
    expect(nightArtState(9)).toBeNull();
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
    expect(part({ ...CALM, sun: "set", signLit: true, bookFill: 1 }, "sun")).toHaveLength(0);
  });

  it("fills the booking book row by row, the rows staggered for the scroll-in", () => {
    expect(part(nightArtState(0), "book-row")).toHaveLength(0);
    const rows = part(nightArtState(2), "book-row");
    expect(rows).toHaveLength(BOOK_ROWS);
    expect(rows.every((row) => row.motion === "fill")).toBe(true);
    expect(new Set(rows.map((row) => row.phase)).size).toBe(BOOK_ROWS);
    expect(part({ ...CALM, sun: "low", signLit: true, bookFill: 0.5 }, "book-row")).toHaveLength(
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

describe("the rush, the assistant and the guest steps", () => {
  it("sets the evening: tables fill, then rain and a blocked terrace, then the late note", () => {
    const [rush, assistant, guest] = [3, 4, 5].map((i) => nightArtState(i));
    expect(rush).toMatchObject({
      sun: "set",
      signLit: true,
      rain: false,
      tableFill: 1,
      note: null,
    });
    expect(assistant).toMatchObject({ rain: true, terraceBlocked: true, note: "terrace" });
    expect(guest).toMatchObject({ rain: true, terraceBlocked: true, note: "late" });
  });

  it("seats the tables against the clock, staggered for the scroll-in", () => {
    expect(part(nightArtState(2), "table")).toHaveLength(0);
    const tables = part(nightArtState(3), "table");
    expect(tables).toHaveLength(TABLE_COUNT);
    expect(tables.every((t) => t.motion === "fill")).toBe(true);
    expect(new Set(tables.map((t) => t.phase)).size).toBe(TABLE_COUNT);
  });

  it("starts the rain and closes the terrace only when the state says so", () => {
    expect(part(nightArtState(3), "rain-drop")).toHaveLength(0);
    expect(part(nightArtState(4), "rain-drop").length).toBeGreaterThan(0);
    expect(part(nightArtState(3), "terrace-block")).toHaveLength(0);
    expect(part(nightArtState(4), "terrace-block")).toHaveLength(1);
  });

  it("names a tone for every new shape and never a colour", () => {
    const added = ["table", "rain-drop", "terrace-block"].flatMap((n) =>
      part(nightArtState(4), n).concat(part(nightArtState(3), n))
    );
    expect(added.length).toBeGreaterThan(0);
    for (const shape of added) {
      expect(shape.tone).toBeDefined();
      for (const key of ["fill", "stroke", "color", "style"])
        expect(shape.attrs[key] ?? "none").toBe("none");
    }
  });
});

describe("the close, after hours and morning steps", () => {
  it("sets the end of the night: numbers card, then moon and stars, then morning light", () => {
    const [close, after, morning] = [6, 7, 8].map((i) => nightArtState(i));
    expect(close).toMatchObject({ sun: "set", signLit: true, tableFill: 1, note: "numbers" });
    expect(close).toMatchObject({ rain: false, terraceBlocked: false, moon: false, stars: false });
    expect(after).toMatchObject({
      sun: "set",
      signLit: false,
      moon: true,
      stars: true,
      note: null,
    });
    expect(morning).toMatchObject({ sun: "rise", signLit: false, moon: false, stars: false });
    expect(morning?.note).toBeNull();
  });

  it("draws the moon and stars only after hours", () => {
    expect(part(nightArtState(6), "moon")).toHaveLength(0);
    expect(part(nightArtState(7), "moon")).toHaveLength(1);
    expect(part(nightArtState(8), "moon")).toHaveLength(0);
    expect(part(nightArtState(6), "star")).toHaveLength(0);
    expect(part(nightArtState(7), "star").length).toBeGreaterThan(0);
  });

  it("twinkles the stars out of step with each other", () => {
    const stars = part(nightArtState(7), "star");
    expect(stars.every((s) => s.motion === "fill")).toBe(true);
    expect(new Set(stars.map((s) => s.phase)).size).toBeGreaterThan(1);
  });

  it("brings the sun back low in the morning, lower than the afternoon sun", () => {
    const morning = part(nightArtState(8), "sun")[0];
    const afternoon = part(nightArtState(0), "sun")[0];
    expect(morning).toBeDefined();
    expect(Number(morning?.attrs["cy"])).toBeGreaterThan(Number(afternoon?.attrs["cy"]));
  });

  it("names a tone for the moon and stars and never a colour", () => {
    const added = ["moon", "star"].flatMap((n) => part(nightArtState(7), n));
    expect(added.length).toBeGreaterThan(0);
    for (const shape of added) {
      expect(shape.tone).toBeDefined();
      for (const key of ["fill", "stroke", "color", "style"])
        expect(shape.attrs[key] ?? "none").toBe("none");
    }
  });
});
