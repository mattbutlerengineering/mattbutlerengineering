import enUS from "../../i18n/catalogs/en-US.json";
import esMX from "../../i18n/catalogs/es-MX.json";
import frCA from "../../i18n/catalogs/fr-CA.json";
import { TERM_POSITIONS } from "../../i18n/terminology.js";
import { describe, it, expect } from "vitest";
import {
  CELL_HEIGHT,
  CELL_WIDTH,
  NODE_HEIGHT,
  NODE_WIDTH,
  diagramSize,
  edgeBetween,
  labelLines,
  CHIP_LABEL_ROOM,
  LABEL_CHAR_WIDTH,
  chipLabelCenterX,
  CHIP_INSET,
  CHIP_SIZE,
  nodeCenter,
} from "./diagram-geometry.js";

describe("diagram geometry", () => {
  it("centres a node in its grid cell", () => {
    expect(nodeCenter([0, 0])).toEqual({ x: CELL_WIDTH / 2, y: CELL_HEIGHT / 2 });
    expect(nodeCenter([2, 3])).toEqual({
      x: CELL_WIDTH / 2 + 2 * CELL_WIDTH,
      y: CELL_HEIGHT / 2 + 3 * CELL_HEIGHT,
    });
  });

  it("starts a horizontal edge at the box edge and ends it at the target's edge", () => {
    const { start, end } = edgeBetween([0, 0], [1, 0]);
    expect(start.x).toBe(CELL_WIDTH / 2 + NODE_WIDTH / 2);
    expect(end.x).toBe(CELL_WIDTH / 2 + CELL_WIDTH - NODE_WIDTH / 2);
    expect(start.y).toBe(end.y);
  });

  it("starts a vertical edge at the bottom of the box", () => {
    const { start, end } = edgeBetween([0, 0], [0, 1]);
    expect(start.y).toBe(CELL_HEIGHT / 2 + NODE_HEIGHT / 2);
    expect(end.y).toBe(CELL_HEIGHT / 2 + CELL_HEIGHT - NODE_HEIGHT / 2);
  });

  it.each([
    ["Regular hours", ["Regular hours"]],
    ["Booking widget", ["Booking", "widget"]],
    ["Horarios de temporada", ["Horarios de", "temporada"]],
    ["Cliente sin reservación", ["Cliente sin", "reservación"]],
    ["Établissement", ["Établissement"]],
    ["Groupe d'établissements", ["Groupe d'", "établissements"]],
    ["Liste d'attente", ["Liste d'", "attente"]],
  ])("wraps %s into %j", (label, lines) => {
    expect(labelLines(label)).toEqual(lines);
  });

  it("sizes the diagram to the cells in use", () => {
    expect(
      diagramSize([
        [0, 0],
        [3, 7],
      ])
    ).toEqual({ width: 4 * CELL_WIDTH, height: 8 * CELL_HEIGHT });
  });
});

const NODE_TERM_IDS = new Set(Object.keys(TERM_POSITIONS).filter((id) => id !== "pause"));

describe("a node with a chip", () => {
  it.each([
    ["en-US", enUS],
    ["es-MX", esMX],
    ["fr-CA", frCA],
  ])(
    "leaves every resource label room beside the chip in %s (no clipping, no overlap)",
    (_tag, catalog) => {
      const labels = Object.entries(catalog.terminology.terms as Record<string, string>).filter(
        ([id]) => NODE_TERM_IDS.has(id)
      );
      expect(labels.length).toBeGreaterThan(10);
      for (const [id, label] of labels) {
        const widest = Math.max(...labelLines(label).map((line) => line.length)) * LABEL_CHAR_WIDTH;
        expect(widest, id).toBeLessThanOrEqual(CHIP_LABEL_ROOM);
      }
    }
  );

  it("centres the label in the room after the chip", () => {
    const left = 100 - NODE_WIDTH / 2;
    const chipEnd = left + CHIP_INSET + CHIP_SIZE;
    expect(chipLabelCenterX(100) - CHIP_LABEL_ROOM / 2).toBeGreaterThan(chipEnd);
    expect(chipLabelCenterX(100) + CHIP_LABEL_ROOM / 2).toBeLessThanOrEqual(left + NODE_WIDTH);
  });
});
