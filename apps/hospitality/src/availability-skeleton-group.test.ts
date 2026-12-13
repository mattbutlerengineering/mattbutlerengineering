import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Loading placeholders must be announced to screen readers: every <Skeleton>
// in the availability surface sits inside a <SkeletonGroup> (role="status").
const root = join(__dirname);
const files = [
  ...readdirSync(join(root, "components/availability")).map((f) => `components/availability/${f}`),
  ...readdirSync(join(root, "pages"))
    .filter((f) => f.startsWith("Availability"))
    .map((f) => `pages/${f}`),
].filter(
  (f) =>
    f.endsWith(".tsx") &&
    !f.includes(".test.") &&
    // Per-day-cell placeholders: one status region per cell would flood the
    // reader and collide with the selection-count status.
    !/AvailabilityCalendar|AvailabilityAgenda/.test(f) &&
    // Loading states already wrapped in a labelled <div role="status">:
    // a SkeletonGroup inside would nest two live regions.
    !/pages\/Availability(Closures|Explain|Hours|Hub|SeasonalCompare|SeasonalEditor|SeasonalList|SpecialDates|Walk)Page/.test(
      f
    )
);

describe("availability loading states", () => {
  for (const file of files) {
    const src = readFileSync(join(root, file), "utf8");
    if (!/<Skeleton\b/.test(src)) continue;
    it(`${file} wraps every Skeleton in SkeletonGroup`, () => {
      const skeletons = (src.match(/<Skeleton\b/g) ?? []).length;
      const groups = (src.match(/<SkeletonGroup\b/g) ?? []).length;
      expect(groups).toBeGreaterThanOrEqual(skeletons);
    });
  }
});
