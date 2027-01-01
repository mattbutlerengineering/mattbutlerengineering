import { readingTextProblems } from "@mbe/ui-quality-capture/reading-text";
import {
  mockPublicFeedback,
  mockPublicInvite,
  mockPublicMenu,
  mockPublicProposal,
} from "./api-mocks.js";
import { expect, test } from "./fixtures.js";

// Guests read these pages on a phone: paragraphs are at least 16px and about 65 characters
// wide (ADR-106), and links in a sentence are underlined (ADR-104).
const ROUTES = [
  "book/e2e-test-bistro",
  "menu/e2e-test-bistro",
  "feedback/token",
  "i/token",
  "p/token",
] as const;

for (const width of [1280, 390]) {
  for (const route of ROUTES) {
    test(`guest reading text at ${width}px: ${route}`, async ({ mockedPage: page }) => {
      await mockPublicMenu(page);
      await mockPublicInvite(page);
      await mockPublicFeedback(page);
      await mockPublicProposal(page);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/hospitality/${route}`);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      const { small, wide, links } = await readingTextProblems(page);
      expect({ small, wide, links }).toEqual({ small: [], wide: [], links: [] });
    });
  }
}
