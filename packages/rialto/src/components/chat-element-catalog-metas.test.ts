import { describe, expect, it } from "vitest";
import type { CatalogMeta } from "./catalog-meta";
import { guestCardsCatalogMeta } from "./GuestCards/GuestCards.catalog";
import { reservationListCatalogMeta } from "./ReservationList/ReservationList.catalog";
import { statCatalogMeta } from "./Stat/Stat.catalog";
import { timelineCatalogMeta } from "./Timeline/Timeline.catalog";
import { timeSlotsCatalogMeta } from "./TimeSlots/TimeSlots.catalog";

/**
 * Wave-1 schema rules for the chat's booking elements (gen-ui-elements-2): the
 * seam validates a nested array as one value and clamps only top-level
 * charLimits, so a nested `.max(` or a strict `z.enum(` would drop the whole
 * element over one long or unexpected value (F13). Add each new element here.
 */
const metas: readonly CatalogMeta[] = [
  reservationListCatalogMeta,
  timeSlotsCatalogMeta,
  guestCardsCatalogMeta,
];

describe.each(metas.map((meta) => [meta.name, meta] as const))("%s catalog meta", (_, meta) => {
  const schemas = Object.entries(meta.propSchemas ?? {});

  it("declares an explicit schema for its nested rows", () => {
    expect(schemas.length).toBeGreaterThan(0);
  });

  it.each(schemas)("%s carries no .max( and no z.enum(", (_prop, source) => {
    expect(source).not.toContain(".max(");
    expect(source).not.toContain("z.enum(");
  });

  it("keeps every top-level prop schema required", () => {
    for (const [, source] of schemas) expect(source).not.toMatch(/\)\.optional\(\)$/);
  });

  it("has no inner double quotes in its description", () => {
    expect(meta.description).not.toContain('"');
  });
});

// Review of gen-ui-elements-2 (major 2, F34): the element writes a bare HH:mm in
// the locale's clock, so the model must copy localTime, not restyle it.
describe.each([
  ["ReservationList", reservationListCatalogMeta],
  ["TimeSlots", timeSlotsCatalogMeta],
] as const)("%s time guidance", (_, meta) => {
  it("tells the model to copy localTime as is, with no 12-hour example to imitate", () => {
    expect(meta.description).toMatch(/localTime[^.]*as is \(HH:mm\)/);
    expect(meta.description).toMatch(/locale's clock/);
    expect(meta.description).not.toMatch(/such as 7:30 PM/);
  });

  it("names formats without a concrete time or date example to imitate", () => {
    expect(concreteTimeOrDateExamples(meta.description)).toEqual([]);
  });
});

// #10988: general elements whose props also carry display times.
describe.each([
  ["Stat", statCatalogMeta],
  ["Timeline", timelineCatalogMeta],
] as const)("%s time guidance", (_, meta) => {
  it("names formats without a concrete time or date example to imitate", () => {
    expect(concreteTimeOrDateExamples(meta.description)).toEqual([]);
  });
});

/**
 * F34: any concrete time or date in a time-bearing description is a format the
 * model copies (a "7:30 PM" example became "09:00 AM" chips). Format NAMES such
 * as HH:mm or YYYY-MM-DD are deliberately allowed: they carry no digits, so
 * they say what to copy without showing a rendering to imitate.
 */
// Whole month names or abbreviations only, so words like Mark do not match.
const MONTH =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const DAY = "\\d{1,2}(?:st|nd|rd|th)?";

const CONCRETE_EXAMPLE_PATTERNS: readonly RegExp[] = [
  /\b\d{1,2}:\d{2}(?:\s?[AaPp]\.?[Mm]\.?)?/g, // 7:30, 19:30, 7:30 PM
  /\b\d{1,2}\s?[AaPp]\.?[Mm]\b\.?/g, // 7 PM, 7pm
  /\b\d{4}-\d{2}-\d{2}\b/g, // 2026-11-03
  /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, // 11/3, 11/03/2026
  new RegExp(`\\b${MONTH}\\.? ${DAY}\\b`, "gi"), // Oct 30, October 30th, OCT 30
  new RegExp(`\\b${DAY}(?: of)? ${MONTH}\\b`, "gi"), // 30 Oct, 30th of October
];

function concreteTimeOrDateExamples(text: string): string[] {
  return CONCRETE_EXAMPLE_PATTERNS.flatMap((pattern) => text.match(pattern) ?? []).filter(
    // Lowercase "may" beside a number is the verb ("may 2 guests"), not the month.
    (match) => !/\bmay\b/.test(match)
  );
}

describe("concreteTimeOrDateExamples", () => {
  it.each([
    "such as 7:30 PM",
    "such as 09:00 AM",
    "at 19:30",
    "around 7pm",
    "on 2026-11-03",
    "on 11/03/2026",
    "such as Friday, Oct 30",
    "on 30 October",
    "October 30th",
    "30th October",
    "the 1st of May",
    "OCT 30",
    "30 OCT",
    "MAY 2",
    "May 2",
    "2 May",
  ])("flags %j", (text) => {
    expect(concreteTimeOrDateExamples(text)).not.toEqual([]);
  });

  it.each([
    "copied as is (HH:mm)",
    "the date as YYYY-MM-DD HH:mm",
    "a number of guests, such as 4",
    "the raw status, such as CONFIRMED",
    "Mark 3 seats",
    "2 separate rows",
    "may 2 guests",
    "up to 2 may be selected",
  ])("allows a format name or a non-time example: %j", (text) => {
    expect(concreteTimeOrDateExamples(text)).toEqual([]);
  });
});

// Non-time props keep their examples: the guard targets times and dates only.
it("keeps ReservationList's non-time status example", () => {
  expect(reservationListCatalogMeta.description).toContain("such as CONFIRMED");
});
