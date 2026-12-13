import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Loading placeholders must be announced to screen readers: every <Skeleton>
// in these surfaces sits inside a <SkeletonGroup> (role="status"). See #11946.
const files = [
  "components/crm/RegularsClubPanel.tsx",
  "components/menus/MenuEditor.tsx",
  "components/venue-team/TeamRolesCard.tsx",
  "components/access-tokens/AccessTokensCard.tsx",
  "components/dashboard/AddSeatingWhatIf.tsx",
  "components/dashboard/TurnedAwayHeatmap.tsx",
  "pages/EventsPage.tsx",
  "pages/EventRequestDetailPage.tsx",
];

describe("loading states announce to screen readers", () => {
  for (const file of files) {
    it(`${file} wraps every Skeleton in SkeletonGroup`, () => {
      const src = readFileSync(join(__dirname, file), "utf8");
      const skeletons = (src.match(/<Skeleton\b/g) ?? []).length;
      const groups = (src.match(/<SkeletonGroup\b/g) ?? []).length;
      expect(skeletons).toBeGreaterThan(0);
      expect(groups).toBeGreaterThanOrEqual(skeletons);
    });
  }
});
