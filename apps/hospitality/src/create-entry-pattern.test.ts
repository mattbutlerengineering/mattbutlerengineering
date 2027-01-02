import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * ADR-107: a staff list page creates a record from a header action into a Dialog
 * (or a Drawer for long availability config). The create form is not mounted in
 * the page body. Nested editor adds, settings cards, guest booking, and panel
 * invites are listed with a reason.
 */
const OVERLAY = /<(?:CreateEntryDialog|Dialog|Drawer|[A-Z]\w*Dialog|[A-Z]\w*Drawer)\b/;
const FORM = /<form[\s>]/;
const CREATE_HOOK = /\buseCreate[A-Z]\w*/;

/** Files that hold a create form outside a list-page overlay, and why. */
const NOT_A_LIST_CREATE: Record<string, string> = {
  "components/booking-widget/GuestDetailsForm.tsx": "guest booking, not a staff list",
  "components/booking-widget/TimeWaitlistJoinView.tsx": "guest booking, not a staff list",
  "components/booking-widget/WaitlistJoinView.tsx": "guest booking, not a staff list",
  "components/booking-widget/EventRequestForm.tsx": "guest booking, not a staff list",
  "components/menus/MenuEditor.tsx": "nested add on an open menu",
  "components/menus/MenuItemRow.tsx": "edit a dish already on the menu",
  "components/access-tokens/AccessTokensCard.tsx": "settings card that reveals a one-time secret",
  "components/settings/OwnerNotificationCard.tsx": "settings edit, not a new record",
  "components/settings/PostVisitDelayForm.tsx": "settings edit, not a new record",
  "components/settings/ProfileCard.tsx": "settings edit, not a new record",
  "components/crm/RegularsClubPanel.tsx": "panel invite, not the Guests page main action",
  "components/crm/MemberWindowForm.tsx": "edit a member window already on the panel",
  "components/golden-hour/experience-settings.tsx": "settings edit",
  "components/floor-plan/TableDetailsForm.tsx": "edit a table already on the plan",
  "components/manage-reservation/GuestAssistantCard.tsx": "guest manage page",
  "pages/PublicFeedbackPage.tsx": "guest page",
};

const LIST_PAGES = [
  "pages/WaitlistPage.tsx",
  "pages/ReservationsPage.tsx",
  "pages/MenusPage.tsx",
  "pages/GuestsPage.tsx",
  "pages/FloorPlansPage.tsx",
  "pages/EventsPage.tsx",
  "pages/TimelinePage.tsx",
] as const;

function sourceOf(file: string): string {
  return readFileSync(join(__dirname, file), "utf8");
}

describe("ADR-107 create-entry pattern", () => {
  it("keeps each list-page create form inside a Dialog, Drawer, or CreateEntryDialog", () => {
    const missing = LIST_PAGES.filter((file) => !OVERLAY.test(sourceOf(file)));
    expect(missing).toEqual([]);
  });

  it("does not mount a waitlist or menus create form in the page body", () => {
    expect(sourceOf("pages/WaitlistPage.tsx")).toMatch(/CreateEntryDialog/);
    expect(sourceOf("pages/MenusPage.tsx")).toMatch(/CreateEntryDialog/);
    expect(sourceOf("pages/WaitlistPage.tsx")).not.toMatch(/<Card>\s*<form/);
  });

  it("fails when a staff file grows a create form with no overlay", () => {
    const files = globSync("**/*.tsx", { cwd: __dirname }).filter(
      (file) => !file.includes(".test.") && !file.startsWith("components/booking-widget/")
    );
    const offenders = files.filter((file) => {
      if (file in NOT_A_LIST_CREATE) return false;
      const source = sourceOf(file);
      if (!FORM.test(source)) return false;
      if (OVERLAY.test(source)) return false;
      return CREATE_HOOK.test(source) || /onCreate|createMenu|createEntry/.test(source);
    });
    expect(offenders).toEqual([]);
  });

  it("lists every remaining exception that still has a form and no overlay", () => {
    const stale = Object.keys(NOT_A_LIST_CREATE).filter((file) => {
      try {
        const source = sourceOf(file);
        return !FORM.test(source);
      } catch {
        return true;
      }
    });
    expect(stale).toEqual([]);
  });
});
