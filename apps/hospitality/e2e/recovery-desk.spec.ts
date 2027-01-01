import type { Page, Route } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import { mockPublicFeedback } from "./api-mocks.js";
import { WCAG_A_AA_TAGS } from "./axe-tags.js";
import { test, expect } from "./fixtures.js";

/**
 * Recovery Desk (Durable Lifecycle & Recovery Desk [8/8], #13687): a guest's low rating becomes a
 * case on the Guests page, the host previews a draft reply, confirms it, and resolves the case.
 *
 * The backend is stubbed in-spec: a guest feedback POST seeds the case list, PATCH mutates it, so
 * the spec drives the real UI against the real client contract.
 */

type MockCase = Record<string, unknown> & { id: string; status: string };

function buildCase(rating: number, comment: string): MockCase {
  return {
    id: "rc_e2e_1",
    venueId: "ven_e2e_001",
    status: "OPEN",
    source: "FEEDBACK",
    reservationId: "res_e2e_1",
    feedbackId: "fb_e2e_1",
    summary: "Waited 40 minutes for our table",
    evidenceSnapshot: {
      version: 1,
      assembledAt: "2026-11-20T23:00:00.000Z",
      venueId: "ven_e2e_001",
      reservation: null,
      timing: {
        scheduledStartTime: "2026-11-20T18:00:00.000Z",
        scheduledEndTime: "2026-11-20T19:30:00.000Z",
        seatedAt: "2026-11-20T18:40:00.000Z",
        departedAt: null,
        seatedDelayMinutes: 40,
        departedDeltaMinutes: null,
        diningDurationMinutes: null,
      },
      reservationEvents: [],
      tableEvents: [],
      waitlistEntries: [],
      deposit: null,
      feedback: {
        id: "fb_e2e_1",
        rating,
        tags: [],
        comment,
        submittedAt: "2026-11-20T22:00:00.000Z",
      },
    },
    resolutionNote: null,
    resolvedBySub: null,
    resolvedAt: null,
    createdAt: "2026-11-20T22:00:00.000Z",
    updatedAt: "2026-11-20T22:00:00.000Z",
  };
}

async function mockRecoveryBackend(page: Page, cases: MockCase[]): Promise<void> {
  const ok = (route: Route, body: unknown, status = 200) =>
    route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });

  await mockPublicFeedback(page);
  // Registered after mockPublicFeedback, so it wins for POST; GET falls back to that mock.
  await page.route(/\/public\/v1\/feedback\/[^/?]+(\?.*)?$/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    cases.push(buildCase(2, "Too long a wait."));
    return ok(route, { data: { submitted: true } });
  });
  await page.route(/\/api\/v1\/recovery-cases\/[^/?]+(\?.*)?$/, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    const body = route.request().postDataJSON() as Record<string, unknown>;
    const index = cases.findIndex((c) => route.request().url().includes(c.id));
    const updated = { ...cases[index], ...body } as MockCase;
    cases[index] = updated;
    return ok(route, { data: updated });
  });
  await page.route(/\/api\/v1\/recovery-cases(\?.*)?$/, (route) =>
    route.request().method() === "GET" ? ok(route, { data: cases }) : route.fallback()
  );
}

test.describe("Recovery Desk", () => {
  test("low rating → case in the desk → draft preview → confirm → resolve", async ({
    directEntryPage: page,
  }) => {
    const cases: MockCase[] = [];
    await mockRecoveryBackend(page, cases);

    // Guest side: a 2-star submission opens a case.
    await page.goto("feedback/res_e2e_1.exp.sig");
    await page.getByRole("radio", { name: "2 stars" }).click();
    await page.getByRole("button", { name: "Send feedback" }).click();
    await expect.poll(() => cases.length).toBe(1);

    // Operator side: the case is in the inbox with its rating and wait delta.
    await page.goto("guests?tab=recovery");
    const inbox = page.getByRole("region", { name: "Recovery Desk" });
    await expect(inbox.getByText("Waited 40 minutes for our table")).toBeVisible();
    await expect(inbox.getByText("2 of 5")).toBeVisible();
    await expect(inbox.getByText("40 min late")).toBeVisible();

    await inbox.getByRole("button", { name: /Waited 40 minutes/ }).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer.getByText("Too long a wait.")).toBeVisible();

    // Preview first; nothing is saved until Confirm.
    await drawer.getByRole("button", { name: "Draft reply" }).click();
    await expect(drawer.getByRole("textbox", { name: "Reply preview" })).toContainText(
      "40 minutes"
    );
    expect(cases[0]?.status).toBe("OPEN");
    await drawer.getByRole("button", { name: "Confirm draft" }).click();
    await expect.poll(() => cases[0]?.status).toBe("DRAFTED");

    await drawer.getByRole("button", { name: "Mark resolved" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Mark resolved" }).click();
    await expect.poll(() => cases[0]?.status).toBe("RESOLVED");
    await expect(inbox.getByText("No cases need recovery")).toBeVisible();
  });

  test("an empty inbox renders the EmptyState", async ({ directEntryPage: page }) => {
    await mockRecoveryBackend(page, []);
    await page.goto("guests?tab=recovery");

    await expect(page.getByText("No cases need recovery")).toBeVisible();
  });

  test("a failed load shows the retry banner and Retry recovers", async ({
    directEntryPage: page,
  }) => {
    const cases = [buildCase(2, "Too long a wait.")];
    await mockRecoveryBackend(page, cases);
    let failing = true;
    await page.route(/\/api\/v1\/recovery-cases(\?.*)?$/, (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      if (failing) {
        return route.fulfill({
          status: 500,
          contentType: "application/problem+json",
          body: JSON.stringify({
            type: "about:blank",
            title: "Internal Server Error",
            status: 500,
          }),
        });
      }
      return route.fallback();
    });
    await page.goto("guests?tab=recovery");

    await expect(page.getByText("Couldn't load recovery cases.")).toBeVisible();
    failing = false;
    await page.getByRole("button", { name: "Retry" }).first().click();
    await expect(page.getByText("Waited 40 minutes for our table")).toBeVisible();
  });

  for (const width of [375, 768, 1280]) {
    test(`no horizontal overflow and no axe violations at ${width}px`, async ({
      directEntryPage: page,
    }) => {
      await mockRecoveryBackend(page, [buildCase(2, "Too long a wait.")]);
      await page.setViewportSize({ width, height: 800 });
      await page.goto("guests?tab=recovery");
      await expect(page.getByText("Waited 40 minutes for our table")).toBeVisible();

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow).toBeLessThanOrEqual(0);

      const results = await new AxeBuilder({ page })
        .include('[aria-labelledby="recovery-desk-heading"]')
        .withTags(WCAG_A_AA_TAGS)
        .analyze();
      expect(results.violations).toHaveLength(0);
    });
  }
});
