import { describe, it, expect } from "vitest";
import { compareWithSuppressions, pruneSuppressions } from "../check-stylelint.mjs";

const counts = (count) => ({ "a.css": { "color-no-hex": { count } } });

describe("stylelint suppressions ratchet (ADR-090)", () => {
  it.each([
    ["a new violation in a clean file", counts(1), {}, [{ actual: 1, allowed: 0 }]],
    ["one more than recorded", counts(3), counts(2), [{ actual: 3, allowed: 2 }]],
    ["a count left stale by a fix", counts(1), counts(2), [{ actual: 1, allowed: 2 }]],
    ["an entry whose file is now clean", {}, counts(2), [{ actual: 0, allowed: 2 }]],
    ["debt that matches its record", counts(2), counts(2), []],
  ])("reports %s", (_name, actual, allowed, expected) => {
    expect(compareWithSuppressions(actual, allowed)).toEqual(
      expected.map((finding) => ({ file: "a.css", rule: "color-no-hex", ...finding }))
    );
  });

  it.each([
    ["lowers a stale count", counts(1), counts(2), counts(1)],
    ["drops a paid-off entry", {}, counts(2), {}],
    ["never raises a count", counts(5), counts(2), counts(2)],
    ["never adds an entry", counts(5), {}, {}],
  ])("pruning %s", (_name, actual, allowed, expected) => {
    expect(pruneSuppressions(actual, allowed)).toEqual(expected);
  });
});
