import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import type { AvailabilityConfigState, DateRule } from "@mbe/types";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import { renderWithApi, resetFakeApi } from "./closure-api-test-helpers.js";
import { SpecialDatesTab } from "./SpecialDatesTab.js";

const SECTION_CLOSURE = {
  id: "bar",
  kind: "closure",
  targetKind: "tables",
  sectionId: "sec-bar",
  tableIds: ["t1"],
  startsOn: "2026-12-24",
  endsOn: "2026-12-24",
} as DateRule;

async function renderTab(sectionNames?: ReadonlyMap<string, string>) {
  const state = {
    version: 7,
    config: {
      schedules: [],
      venueServices: [],
      scheduleServices: [],
      assignments: [],
      dateRules: [SECTION_CLOSURE],
    },
  } as unknown as AvailabilityConfigState;
  const view = renderWithApi(
    <SpecialDatesTab
      venueId="venue-1"
      state={state}
      timezone="America/Los_Angeles"
      today="2026-12-01"
      onStale={vi.fn()}
      isManager
      sectionNames={sectionNames}
    />
  );
  // The list is a skeleton until the closure counts and holiday marks are in.
  await screen.findByRole("button", { name: /^(Plan|View) holidays$/ });
  return view;
}

describe("SpecialDatesTab: a section closure (ADR-032)", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(resetFakeApi);

  it("names the section the closure is for", async () => {
    await renderTab(new Map([["sec-bar", "Bar"]]));
    expect(screen.getByText(/ · Bar closed$/)).toBeInTheDocument();
  });

  it("reads as a plain closure while the section's name is not known", async () => {
    await renderTab();
    expect(screen.queryByText(/Bar closed/)).toBeNull();
    expect(screen.getByText(/ · Closed$/)).toBeInTheDocument();
  });
});
