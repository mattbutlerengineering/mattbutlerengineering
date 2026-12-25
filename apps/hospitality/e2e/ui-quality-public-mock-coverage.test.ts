import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * A public (unauthenticated, `<GuestSurface>`-wrapped) route in `main.tsx` whose
 * page hits a real API gets a 502 in the ui-quality capture unless that API is
 * mocked in `ui-quality.capture.ts` — three separate pages (invites #8763,
 * proposals #11939, feedback #13817) shipped their route before their mock, each
 * requiring its own follow-up fix. This maps every public page that fetches
 * unconditionally to the mock(s) it needs, so adding a ninth such page without
 * updating this map — and installing the mock it names — fails here instead of
 * at the next ui-quality audit.
 */
const PUBLIC_PAGE_TO_MOCKS: Record<string, string[]> = {
  PublicBookingPage: ["mockApi"],
  PublicMenusPage: ["mockPublicMenu"],
  PublicMenuPage: ["mockPublicMenu"],
  InvitePage: ["mockPublicInvite"],
  ProposalPage: ["mockPublicProposal"],
  PublicFeedbackPage: ["mockPublicFeedback"],
};

/**
 * ManageReservationPage and ManageSlotAlertPage fetch only once a URL query
 * param (`token`, `venue`) is present (`ManageReservationPage.tsx`'s
 * `enabled: !!token`, `ManageSlotAlertPage.tsx`'s `enabled: Boolean(venueSlug)`).
 * `route-fixtures.json` supplies neither route key today, so neither page
 * fetches during the capture and no mock exists for either (`mockApi` has no
 * `/public/v1/reservations/manage` route; no mock registers a slot-alert route
 * at all). The moment a fixture override appears for either route key below,
 * its page starts fetching for real — this fails until a mock is added and the
 * page is moved into `PUBLIC_PAGE_TO_MOCKS`.
 */
const UNFIXTURED_GATED_PAGES: Record<string, string> = {
  ManageReservationPage: "reservations/manage",
  ManageSlotAlertPage: "slot-alerts/manage",
};

function guestSurfacePages(mainTsxSrc: string): Set<string> {
  const pages = new Set<string>();
  const blockPattern = /<GuestSurface>([\s\S]*?)<\/GuestSurface>/g;
  for (const block of mainTsxSrc.matchAll(blockPattern)) {
    const inner = block[1] ?? "";
    // Skip the `<Suspense fallback={<LoadingPage />}>` wrapper: the page we
    // want is the Suspense child, not its loading fallback.
    const withoutFallback = inner.replace(/fallback=\{<\w+Page\s*\/>\}/, "");
    const pageMatch = withoutFallback.match(/<(\w+Page)\b/);
    if (pageMatch?.[1]) pages.add(pageMatch[1]);
  }
  return pages;
}

describe("ui-quality public mock coverage", () => {
  const mainTsxSrc = readFileSync(resolve(__dirname, "../src/main.tsx"), "utf8");
  const captureSrc = readFileSync(resolve(__dirname, "ui-quality.capture.ts"), "utf8");
  const routeFixtures = JSON.parse(
    readFileSync(resolve(__dirname, "../../../scripts/ui-quality/route-fixtures.json"), "utf8")
  ) as Record<string, Record<string, string>>;

  it("maps every GuestSurface public page in main.tsx — adding a new one needs an entry here", () => {
    const actual = [...guestSurfacePages(mainTsxSrc)].sort();
    const expected = [
      ...Object.keys(PUBLIC_PAGE_TO_MOCKS),
      ...Object.keys(UNFIXTURED_GATED_PAGES),
    ].sort();
    expect(actual).toEqual(expected);
  });

  it("installs every mapped mock in the ui-quality capture spec", () => {
    const requiredMocks = [...new Set(Object.values(PUBLIC_PAGE_TO_MOCKS).flat())].sort();
    for (const mock of requiredMocks) {
      expect(captureSrc).toContain(`${mock}(page)`);
    }
  });

  it("gives none of the unfixtured gated pages a fixture override yet", () => {
    const hospitalityFixtures = routeFixtures.hospitality ?? {};
    for (const routeKey of Object.values(UNFIXTURED_GATED_PAGES)) {
      expect(hospitalityFixtures).not.toHaveProperty(routeKey);
    }
  });
});
