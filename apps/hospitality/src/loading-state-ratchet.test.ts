import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// ADR-057: two rules are held by this file. Each baseline lists the files that
// predate the rule and how many deviations each may still have. A baseline only
// ever shrinks: fix a file, then lower or delete its entry.

// Rule 1: a loading placeholder is announced, so every <Skeleton> sits inside a
// <SkeletonGroup> (role="status").
const BARE_SKELETON_BASELINE: Record<string, number> = {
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

// Rule 2: a save, create or send is confirmed by a Toast, not an inline success
// Alert that stays on the page.
const SUCCESS_ALERT_BASELINE: Record<string, number> = {
  "components/crm/RegularsClubPanel.tsx": 1,
  "components/venue-profile/VenueProfileCard.tsx": 1,
  "components/venue-tonight-note/TonightNoteCard.tsx": 1,
  "pages/ProfilePage.tsx": 1,
  "pages/ProposalPage.tsx": 1,
  "pages/SettingsPage.tsx": 1,
};

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return /\.tsx$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

/** Skeletons that are not nested inside a SkeletonGroup. */
function bareSkeletons(src: string): number {
  let depth = 0;
  let bare = 0;
  for (const [token] of src.matchAll(/<SkeletonGroup\b|<\/SkeletonGroup>|<Skeleton\b/g)) {
    if (token === "<SkeletonGroup") depth += 1;
    else if (token === "</SkeletonGroup>") depth = Math.max(0, depth - 1);
    else if (depth === 0) bare += 1;
  }
  return bare;
}

/** Alerts whose opening tag carries variant="success". */
function successAlerts(src: string): number {
  return (src.match(/<Alert\b[^<]{0,200}?variant="success"/g) ?? []).length;
}

const files = tsxFiles(__dirname).map(
  (f) => [relative(__dirname, f), readFileSync(f, "utf8")] as const
);

function ratchet(
  title: string,
  count: (src: string) => number,
  baseline: Record<string, number>,
  hint: string
) {
  describe(title, () => {
    const found = files.map(([f, src]) => [f, count(src)] as const).filter(([, n]) => n > 0);

    it("no file has more deviations than its baseline", () => {
      const over = found
        .filter(([f, n]) => n > (baseline[f] ?? 0))
        .map(([f, n]) => `${f}: ${n} > ${baseline[f] ?? 0}`);
      expect(over, hint).toEqual([]);
    });

    it("baseline shrinks when a file is fixed", () => {
      const stale = Object.entries(baseline)
        .filter(([f, n]) => (found.find(([ff]) => ff === f)?.[1] ?? 0) < n)
        .map(([f]) => f);
      expect(stale, "lower or remove these baseline entries").toEqual([]);
    });
  });
}

ratchet(
  "ADR-057 loading placeholders are announced (ratchet)",
  bareSkeletons,
  BARE_SKELETON_BASELINE,
  "wrap new Skeletons in <SkeletonGroup>"
);

ratchet(
  "ADR-057 saves confirm with a Toast, not an inline success Alert (ratchet)",
  successAlerts,
  SUCCESS_ALERT_BASELINE,
  "confirm a save, create or send with useToast; see ADR-057"
);
