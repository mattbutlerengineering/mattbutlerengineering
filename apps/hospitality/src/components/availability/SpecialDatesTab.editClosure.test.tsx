import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import type { AvailabilityConfigState, DateRule } from "@mbe/types";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import { fakeApi, renderWithApi, resetFakeApi } from "./closure-api-test-helpers.js";
import { SpecialDatesTab } from "./SpecialDatesTab.js";

const rule = (patch: Partial<DateRule> & { id: string }): DateRule =>
  ({ kind: "closure", targetKind: "venue", ...patch }) as DateRule;

const RANGE = rule({ id: "holidays", startsOn: "2026-12-24", endsOn: "2026-12-26" });
const ONE_DATE = rule({ id: "party", startsOn: "2026-12-31", endsOn: "2026-12-31" });
const PAST = rule({ id: "past", startsOn: "2026-11-02", endsOn: "2026-11-03" });
const WEEKLY = rule({
  id: "mondays",
  startsOn: "2027-01-05",
  endsOn: "2027-03-30",
  repeat: { version: 1, weekdays: [1] },
});
const ENDS_EARLY = rule({
  id: "stop",
  startsOn: "2027-02-01",
  endsOn: "2027-02-01",
  window: { version: 1, from: 1320, to: 1380 },
});

async function renderTab(rules: DateRule[], isManager = true) {
  const state = {
    version: 7,
    config: {
      schedules: [],
      venueServices: [],
      scheduleServices: [],
      assignments: [],
      dateRules: rules,
    },
  } as unknown as AvailabilityConfigState;
  const view = renderWithApi(
    <SpecialDatesTab
      venueId="venue-1"
      state={state}
      timezone="America/Los_Angeles"
      today="2026-12-01"
      onStale={vi.fn()}
      isManager={isManager}
    />
  );
  // The list is a skeleton until the closure counts and holiday marks are in.
  await screen.findByRole("button", { name: /^(Plan|View) holidays$/ });
  return view;
}

describe("SpecialDatesTab: Edit on a one-date or range closure (#7984)", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    resetFakeApi();
    fakeApi.floorPlanSections.list.mockResolvedValue([{ id: "sec-bar", name: "Bar" }]);
  });

  it("offers Edit on an upcoming one-date and range closure, each named by its dates", async () => {
    await renderTab([RANGE, ONE_DATE]);
    expect(screen.getAllByRole("button", { name: /^Edit closure for / })).toHaveLength(2);
  });

  it.each([
    ["a Host", [RANGE], false],
    ["a closure that is over", [PAST], true],
    ["a repeating closure, which has Edit dates…", [WEEKLY], true],
    ["a closure that ends within the day", [ENDS_EARLY], true],
  ])("offers no Edit to %s", async (_name, rules, isManager) => {
    await renderTab(rules as DateRule[], isManager as boolean);
    expect(screen.queryByRole("button", { name: /^Edit closure for / })).toBeNull();
  });

  it("opens the closure in the Close dialog, as it is saved", async () => {
    await renderTab([RANGE]);
    fireEvent.click(screen.getByRole("button", { name: /^Edit closure for / }));
    const dialog = screen.getByRole("dialog", { name: "Edit closure" });
    expect(within(dialog).getByRole("combobox", { name: "When" })).toHaveTextContent("Date range");
  });
});
