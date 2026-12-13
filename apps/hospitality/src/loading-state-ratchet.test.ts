import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// ADR-057: a loading placeholder is announced. Every <Skeleton> sits inside a
// <SkeletonGroup> (role="status"). Files below predate the rule; each number
// is how many bare Skeletons the file may still have. It only ever shrinks.
const BASELINE: Record<string, number> = {
  "components/availability/AvailabilityAgenda.tsx": 1,
  "components/availability/AvailabilityCalendar.tsx": 1,
  "components/timeline/TimelineSkeleton.tsx": 2,
  "pages/AdminPage.tsx": 1,
  "pages/AvailabilityClosuresPage.tsx": 1,
  "pages/AvailabilityExplainPage.tsx": 1,
  "pages/AvailabilityHoursPage.tsx": 1,
  "pages/AvailabilityHubPage.tsx": 1,
  "pages/AvailabilitySeasonalComparePage.tsx": 1,
  "pages/AvailabilitySeasonalEditorPage.tsx": 1,
  "pages/AvailabilitySeasonalListPage.tsx": 1,
  "pages/AvailabilitySpecialDatesPage.tsx": 1,
  "pages/AvailabilityWalkPage.tsx": 1,
  "pages/FloorPlanEditorPage.tsx": 2,
  "pages/ReservationsPage.tsx": 1,
};

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return /\.tsx$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

function bareSkeletons(src: string): number {
  let depth = 0;
  let bare = 0;
  for (const m of src.matchAll(/<(\/?)(SkeletonGroup|Skeleton)\b/g)) {
    if (m[2] === "SkeletonGroup") depth += m[1] ? -1 : 1;
    else if (!m[1] && depth <= 0) bare += 1;
  }
  return bare;
}

describe("ADR-057 loading placeholders are announced (ratchet)", () => {
  const found = tsxFiles(__dirname)
    .map((f) => [relative(__dirname, f), bareSkeletons(readFileSync(f, "utf8"))] as const)
    .filter(([, n]) => n > 0);

  it("no file has more bare Skeletons than its baseline", () => {
    const over = found
      .filter(([f, n]) => n > (BASELINE[f] ?? 0))
      .map(([f, n]) => `${f}: ${n} > ${BASELINE[f] ?? 0}`);
    expect(over, "wrap new Skeletons in <SkeletonGroup>").toEqual([]);
  });

  it("baseline shrinks when a file is fixed", () => {
    const stale = Object.entries(BASELINE)
      .filter(([f, n]) => (found.find(([ff]) => ff === f)?.[1] ?? 0) < n)
      .map(([f]) => f);
    expect(stale, "lower or remove these baseline entries").toEqual([]);
  });
});
