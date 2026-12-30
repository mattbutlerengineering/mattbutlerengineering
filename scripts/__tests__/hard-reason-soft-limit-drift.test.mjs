import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  findMissingKeys,
  parseCatalogReasonKeys,
  parseCatalogLimitKeys,
  parseHardReasons,
  parseSoftLimits,
} from "../hard-reason-soft-limit-drift.mjs";

const REPO_ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const SLOTS_TS = path.join(REPO_ROOT, "packages/availability/src/slots.ts");
const EN_US_CATALOG = path.join(REPO_ROOT, "apps/hospitality/src/i18n/catalogs/en-US.json");

describe("parseHardReasons", () => {
  it("extracts every union member, including one sharing a line with the closing semicolon", () => {
    const source = [
      "export type SoftLimit = " + '"pacing" | "party_size";',
      "export type HardReason =",
      '  | "closed"',
      '  | "booking_closed"',
      '  | "conflict";',
      "",
      "export type Other = string;",
    ].join("\n");
    expect(parseHardReasons(source)).toEqual(["closed", "booking_closed", "conflict"]);
  });

  it("returns an empty array when the type is missing, instead of throwing", () => {
    expect(parseHardReasons("export type Other = string;")).toEqual([]);
  });
});

describe("parseSoftLimits", () => {
  it("extracts a single-line pipe-separated union", () => {
    expect(parseSoftLimits('export type SoftLimit = "pacing" | "party_size";')).toEqual([
      "pacing",
      "party_size",
    ]);
  });

  it("returns an empty array when the type is missing, instead of throwing", () => {
    expect(parseSoftLimits("export type Other = string;")).toEqual([]);
  });
});

describe("parseCatalogReasonKeys", () => {
  it("reads newReservation.check.reason's keys", () => {
    expect(
      parseCatalogReasonKeys({
        newReservation: { check: { reason: { closed: "x", conflict: "y" } } },
      })
    ).toEqual(["closed", "conflict"]);
  });

  it("returns an empty array when the block is missing", () => {
    expect(parseCatalogReasonKeys({})).toEqual([]);
  });
});

describe("parseCatalogLimitKeys", () => {
  it("reads newReservation.check.limit's keys", () => {
    expect(
      parseCatalogLimitKeys({ newReservation: { check: { limit: { pacing: "x" } } } })
    ).toEqual(["pacing"]);
  });

  it("returns an empty array when the block is missing", () => {
    expect(parseCatalogLimitKeys({})).toEqual([]);
  });
});

describe("findMissingKeys", () => {
  it("reports a union member with no catalog key", () => {
    expect(findMissingKeys(["closed", "new_reason"], ["closed"])).toEqual(["new_reason"]);
  });

  it("reports nothing when every union member has a catalog key", () => {
    expect(findMissingKeys(["closed"], ["closed", "unused-key"])).toEqual([]);
  });
});

describe("real sources", () => {
  it("every HardReason has a newReservation.check.reason catalog key, so staff never sees raw English for a booking refusal (#15138)", () => {
    const source = readFileSync(SLOTS_TS, "utf8");
    const reasons = parseHardReasons(source);
    // A parser gone blind (e.g. the type got renamed) would report zero
    // reasons and a vacuous pass; fail loudly instead.
    expect(reasons.length).toBeGreaterThan(0);

    const catalog = JSON.parse(readFileSync(EN_US_CATALOG, "utf8"));
    expect(findMissingKeys(reasons, parseCatalogReasonKeys(catalog))).toEqual([]);
  });

  it("every SoftLimit has a newReservation.check.limit catalog key", () => {
    const source = readFileSync(SLOTS_TS, "utf8");
    const limits = parseSoftLimits(source);
    expect(limits.length).toBeGreaterThan(0);

    const catalog = JSON.parse(readFileSync(EN_US_CATALOG, "utf8"));
    expect(findMissingKeys(limits, parseCatalogLimitKeys(catalog))).toEqual([]);
  });
});
