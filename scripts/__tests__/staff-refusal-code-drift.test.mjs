import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  findMissingCatalogKeys,
  parseCatalogCodes,
  parseStaffRefusalCodes,
} from "../staff-refusal-code-drift.mjs";

const REPO_ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const BOOKING_REFUSAL_TS = path.join(
  REPO_ROOT,
  "services/reservations/src/services/booking-refusal.ts"
);
const EN_US_CATALOG = path.join(REPO_ROOT, "apps/hospitality/src/i18n/catalogs/en-US.json");

describe("parseStaffRefusalCodes", () => {
  it("extracts every union member, including one sharing a line with the closing semicolon", () => {
    const source = [
      "export type StaffRefusalCode =",
      '  | "slot-taken"',
      '  | "booking-changed"',
      '  | "deposit-not-possible";',
      "",
      "export type Other = string;",
    ].join("\n");
    expect(parseStaffRefusalCodes(source)).toEqual([
      "slot-taken",
      "booking-changed",
      "deposit-not-possible",
    ]);
  });

  it("returns an empty array when the type is missing, instead of throwing", () => {
    expect(parseStaffRefusalCodes("export type Other = string;")).toEqual([]);
  });
});

describe("parseCatalogCodes", () => {
  it("reads the staffRefusal block's keys", () => {
    expect(
      parseCatalogCodes({ staffRefusal: { "slot-taken": "x", "booking-changed": "y" } })
    ).toEqual(["slot-taken", "booking-changed"]);
  });

  it("returns an empty array when the catalog has no staffRefusal block", () => {
    expect(parseCatalogCodes({})).toEqual([]);
  });
});

describe("findMissingCatalogKeys", () => {
  it("reports a union member with no catalog key", () => {
    expect(findMissingCatalogKeys(["slot-taken", "new-code"], ["slot-taken"])).toEqual([
      "new-code",
    ]);
  });

  it("reports nothing when every union member has a catalog key", () => {
    expect(findMissingCatalogKeys(["slot-taken"], ["slot-taken", "unused-key"])).toEqual([]);
  });
});

describe("real sources", () => {
  it("every StaffRefusalCode has a staffRefusal catalog key, so the staff member never sees raw English", () => {
    const codes = parseStaffRefusalCodes(readFileSync(BOOKING_REFUSAL_TS, "utf8"));
    // A parser gone blind (e.g. the type got renamed) would report zero
    // codes and a vacuous pass; fail loudly instead.
    expect(codes.length).toBeGreaterThan(0);

    const catalogCodes = parseCatalogCodes(JSON.parse(readFileSync(EN_US_CATALOG, "utf8")));
    expect(findMissingCatalogKeys(codes, catalogCodes)).toEqual([]);
  });
});
