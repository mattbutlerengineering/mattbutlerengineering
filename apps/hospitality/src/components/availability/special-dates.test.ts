import { describe, expect, it } from "vitest";
import type { AvailabilityBlock, ClosureSummary, DateException } from "@mbe/types";
import {
  orphanRefundRules,
  refundFailureLabel,
  specialDateRows,
  type SpecialDateRule,
} from "./special-dates.js";

const closedEx = (id: string, startsOn: string, endsOn = startsOn): DateException => ({
  id,
  kind: "closed",
  startsOn,
  endsOn,
  source: "manual",
});

const hoursEx = (id: string, startsOn: string): DateException => ({
  id,
  kind: "different_hours",
  startsOn,
  endsOn: startsOn,
  source: "manual",
  services: { version: 1, services: [] },
});

const block = (
  id: string,
  startsOn: string,
  over: Partial<Extract<AvailabilityBlock, { targetKind: "venue" }>> = {}
): AvailabilityBlock => ({
  id,
  targetKind: "venue",
  startsOn,
  endsOn: startsOn,
  repeatWeekdays: [],
  excludedDates: [],
  source: "manual",
  ...over,
});

const summary = (ruleId: string, over: Partial<ClosureSummary> = {}): ClosureSummary => ({
  ruleId,
  total: 0,
  cancelled: 0,
  sent: 0,
  rebooked: 0,
  unreachable: 0,
  refundFailed: 0,
  refundFailures: [],
  refundPending: 0,
  ...over,
});

const TODAY = "2026-12-01";
const RULES: SpecialDateRule[] = [
  closedEx("past", "2026-11-20"),
  hoursEx("hours", "2026-12-31"),
  closedEx("xmas", "2026-12-24"),
  block("mondays", "2027-01-05", {
    repeatWeekdays: [1],
    endsOn: "2027-03-30",
  }),
];

const ids = (filter: Parameters<typeof specialDateRows>[2]) =>
  specialDateRows(RULES, TODAY, filter).map((r) => r.rule.id);

describe("specialDateRows", () => {
  it("lists exceptions and blocks, upcoming first, without past", () => {
    expect(ids("all")).toEqual(["xmas", "hours", "mondays"]);
  });

  it("filters to closures, special hours, repeating or past", () => {
    expect(ids("closures")).toEqual(["xmas", "mondays"]);
    expect(ids("special_hours")).toEqual(["hours"]);
    expect(ids("repeating")).toEqual(["mondays"]);
    expect(ids("past")).toEqual(["past"]);
  });

  it("keeps an open-ended block upcoming", () => {
    const open = block("open", "2026-11-01", { endsOn: null });
    expect(specialDateRows([open], TODAY, "all")).toHaveLength(1);
  });
});

describe("orphanRefundRules", () => {
  it("returns outcomes with refunds a retry can touch whose rule is not listed", () => {
    const summaries = [
      summary("xmas", { refundFailed: 1 }),
      summary("tonight", { refundPending: 2 }),
      summary("reopened", { refundFailed: 1 }),
      summary("settled", { total: 3 }),
    ];

    expect(orphanRefundRules(summaries, ["xmas"]).map((s) => s.ruleId)).toEqual([
      "tonight",
      "reopened",
    ]);
  });
});

describe("refundFailureLabel", () => {
  const format = (cents: number, currency: string) => `${currency}:${cents}`;

  it("formats the amount in the deposit's own currency", () => {
    const failure = { outcomeId: "o", guestName: "Rivera", amountCents: 4000, currency: "cad" };
    expect(refundFailureLabel(failure, format, "Unnamed")).toBe("Rivera (cad:4000)");
  });

  it("drops the amount when it or its currency is unknown", () => {
    const failure = { outcomeId: "o", guestName: null, amountCents: 4000, currency: null };
    expect(refundFailureLabel(failure, format, "Unnamed")).toBe("Unnamed");
  });
});
