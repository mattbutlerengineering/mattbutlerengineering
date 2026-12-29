import { describe, expect, it } from "vitest";
import { compareCells } from "./compare-cells";

describe("compareCells", () => {
  it.each([
    ["numbers", [2, 9, 10]],
    ["numbers written as text", ["2", "9", "10"]],
    ["a number beside a text one", [9, "10", 11]],
    ["decimals", ["9.25", "9.5", "10"]],
    ["negatives", ["-5", "-3", "4"]],
    ["amounts", ["$90", "$900.50", "$1,200"]],
    ["French amounts", ["90,50 $", "900 $", "1\u00a0200 $"]],
    ["Canadian dollars abroad", ["CA$90.00", "CA$900.00", "CA$1,200.00"]],
    ["amounts with a currency code", ["USD 90.00", "USD 900.00", "USD 1,200.00"]],
    ["amounts with a code after", ["90,00 CHF", "900,00 CHF", "1\u00a0200,00 CHF"]],
    ["US dollars in French", ["90,00 $ US", "900,00 $ US", "1\u00a0200,00 $ US"]],
    ["changes with a sign", ["-2", "0", "+3", "5"]],
    ["codes that are not money", ["A12", "B2", "VIP 1"]],
    ["shares", ["5%", "12%", "100%"]],
    ["clock times", ["11:30 AM", "12:30 PM", "1:00 PM", "7:00 PM", "10:00 PM"]],
    ["Spanish clock times", ["9:00 a.m.", "1:00 p.m.", "10:00 p.m."]],
    ["24-hour times", ["9:30", "17:00", "21:15"]],
    ["names with a number", ["Table 2", "Table 10"]],
    ["words", ["Álvarez", "Baker", "Chen"]],
    ["ISO dates", ["2026-09-30", "2026-10-02"]],
  ])("orders %s", (_name, ordered) => {
    expect([...ordered].reverse().sort((a, b) => compareCells(a, b, "asc"))).toEqual(ordered);
    expect([...ordered].sort((a, b) => compareCells(a, b, "desc"))).toEqual([...ordered].reverse());
  });

  it.each(["asc", "desc"] as const)("keeps blanks last when sorted %s", (direction) => {
    const sorted = [null, "2", "", "—", "1", undefined].sort((a, b) =>
      compareCells(a, b, direction)
    );
    expect(sorted.slice(0, 2)).toEqual(direction === "asc" ? ["1", "2"] : ["2", "1"]);
  });
});
