import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SHEET_BLOCK_SIZE, reservationSheetSize } from "./sheet-size.js";

const PLAIN = {
  notes: null,
  occasion: "none",
  seatingPreference: "no_preference",
  status: "CONFIRMED",
  cancellationReason: null,
  cancellationNote: null,
} as const;

describe("reservationSheetSize", () => {
  it("makes room for an occasion or a seating request above the actions (#15013)", () => {
    expect(reservationSheetSize({ ...PLAIN, occasion: "birthday" }, false)).toBe("default");
    expect(reservationSheetSize({ ...PLAIN, seatingPreference: "bar" }, false)).toBe("default");
    expect(reservationSheetSize(PLAIN, false)).toBe("compact");
  });

  it.each([
    ["Birthday celebration", false, "default"],
    ["Birthday celebration", true, "default"],
    [null, true, "default"],
    [null, false, "compact"],
  ] as const)("notes %j, expanded %s → %s", (notes, expanded, size) => {
    expect(reservationSheetSize({ ...PLAIN, notes }, expanded)).toBe(size);
  });

  it("makes room for profile notes and for why a booking was cancelled", () => {
    expect(reservationSheetSize(PLAIN, false, { notes: "Severe shellfish allergy" })).toBe(
      "default"
    );
    expect(reservationSheetSize(PLAIN, false, { notes: "  " })).toBe("compact");
    expect(
      reservationSheetSize(
        { ...PLAIN, status: "CANCELLED", cancellationReason: "other", cancellationNote: null },
        false
      )
    ).toBe("default");
  });

  it("makes room for a staff note about the guest (#15063)", () => {
    const staffNote = (text: string) => ({
      staffNotes: [{ text, createdBy: "u1", createdAt: "2026-11-03T18:00:00.000Z" }],
    });
    expect(reservationSheetSize(PLAIN, false, staffNote("Hates drafts"))).toBe("default");
    expect(reservationSheetSize(PLAIN, false, staffNote(" "))).toBe("compact");
  });

  it("makes room for why a booking went past a limit (#15072)", () => {
    expect(reservationSheetSize({ ...PLAIN, overrideReason: "Regular" }, false)).toBe("default");
  });

  it("stays compact for whitespace-only notes while collapsed", () => {
    expect(reservationSheetSize({ ...PLAIN, notes: "   " }, false)).toBe("compact");
  });
});

/* ── Rialto Drawer drift guard ─────────────────────────────────────
 * SHEET_BLOCK_SIZE mirrors the bottom Drawer's heights so the grid can keep
 * a selected block clear of the sheet. Read the real rialto source rather
 * than trusting the mirror: if rialto changes a height, this fails.
 *
 * Resolved from `process.cwd()` (vitest runs from apps/hospitality), as in
 * `components/floor-plan/TableShape.test.tsx`.
 */
const DRAWER_CSS_PATH = resolve(
  process.cwd(),
  "../../packages/rialto/src/components/Drawer/Drawer.module.css"
);

function heightOf(css: string, selector: string): string | undefined {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const block = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`))?.[1];
  return block?.match(/(?:^|\s)height:\s*([^;]+);/)?.[1]?.trim();
}

describe("SHEET_BLOCK_SIZE mirrors rialto's bottom Drawer", () => {
  const css = readFileSync(DRAWER_CSS_PATH, "utf-8");

  it("default matches `.bottom`", () => {
    expect(heightOf(css, ".bottom")).toBe(SHEET_BLOCK_SIZE.default);
  });

  it("compact matches `.compact.bottom`", () => {
    expect(heightOf(css, ".compact.bottom")).toBe(SHEET_BLOCK_SIZE.compact);
  });
});
