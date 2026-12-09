import { afterEach, beforeEach, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigState, ClosureSummary, DateRule } from "@mbe/types";
import { fakeApi, renderWithApi, resetFakeApi } from "./closure-api-test-helpers.js";
import { SpecialDatesTab, type SpecialDatesTabProps } from "./SpecialDatesTab.js";

/**
 * Shared setup for the SpecialDatesTab test files, which run the tab on its real hooks over the
 * fake API of `closure-api-test-helpers`. A file mocks `hooks/useApiClient.js` (returning
 * `fakeApi`) and `@mbe/auth/react`, then calls `setupSpecialDatesCase()` once at its top level.
 */

export const summary = (ruleId: string, over: Partial<ClosureSummary> = {}): ClosureSummary => ({
  ruleId,
  total: 14,
  cancelled: 14,
  sent: 11,
  rebooked: 1,
  unreachable: 2,
  refundFailed: 0,
  refundFailures: [],
  refundPending: 0,
  ...over,
});

export const RULES = [
  {
    id: "xmas",
    kind: "closure",
    targetKind: "venue",
    startsOn: "2026-12-24",
    endsOn: "2026-12-24",
    guestMessage: "Closed for a private event.",
  },
  {
    id: "mondays",
    kind: "closure",
    targetKind: "venue",
    startsOn: "2027-01-05",
    endsOn: "2027-03-30",
    repeat: { version: 1, weekdays: [1] },
  },
] as DateRule[];

export const STATE = {
  version: 7,
  config: {
    schedules: [],
    venueServices: [],
    scheduleServices: [],
    assignments: [],
    dateRules: RULES,
  },
} as unknown as AvailabilityConfigState;

/** `STATE` with `dateRules` swapped for `rules`. */
export const stateWith = (rules: readonly DateRule[]): AvailabilityConfigState =>
  ({ ...STATE, config: { ...STATE.config, dateRules: rules } }) as AvailabilityConfigState;

/** `STATE` with `extra` after the base rules. */
export const stateAlso = (...extra: readonly DateRule[]): AvailabilityConfigState =>
  stateWith([...RULES, ...extra]);

/**
 * The venue this case runs under. A venue's own saves outlive a case (`use-reload-hold`), and a
 * later case's version 7 would read as behind them and hold the editors, so each case has its own.
 */
export let venueId = "venue-0";
let venueCount = 0;

const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView;

/** Register the per-case reset: fake API, a fresh venue, and the Select's `scrollIntoView` stub. */
export function setupSpecialDatesCase(): void {
  beforeEach(() => {
    resetFakeApi();
    venueCount += 1;
    venueId = `venue-${venueCount}`;
    const { availability } = fakeApi;
    availability.listClosures.mockResolvedValue([summary("xmas")]);
    availability.reopenClosure.mockResolvedValue({ version: 6, changeId: "c" });
    availability.retryClosureRefunds.mockResolvedValue({ enqueued: 1 });
    // jsdom has no scrollIntoView; the Select's listbox calls it when it opens.
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
  });
}

type TabOverrides = Partial<Omit<SpecialDatesTabProps, "ref">>;

export function tabElement(
  isManager = true,
  state: AvailabilityConfigState = STATE,
  over: TabOverrides = {}
): ReactNode {
  return (
    <SpecialDatesTab
      venueId={venueId}
      state={state}
      timezone="America/Los_Angeles"
      today="2026-12-01"
      onStale={vi.fn()}
      isManager={isManager}
      {...over}
    />
  );
}

/** The tab in a toast region and `<main>`, same as `renderWithApi` wraps it, for `rerender`. */
export const inShell = (ui: ReactNode): ReactNode => (
  <ToastProvider>
    <main>{ui}</main>
  </ToastProvider>
);

/** Render the tab and wait for the closure counts and holiday marks (the list is a skeleton before). */
export async function renderTab(
  isManager = true,
  state: AvailabilityConfigState = STATE,
  over: TabOverrides = {}
): Promise<ReturnType<typeof renderWithApi>> {
  const view = renderWithApi(tabElement(isManager, state, over));
  await screen.findByRole("button", { name: /^(Plan|View) holidays$/ });
  return view;
}

/** Answer the "which dates" question that Edit asks on a range or repeating special-hours row. */
export function pickScope(choice: string): void {
  const dialog = screen.getByRole("dialog", { name: "Edit special hours" });
  fireEvent.click(within(dialog).getByRole("radio", { name: choice }));
  fireEvent.click(within(dialog).getByRole("button", { name: "Continue" }));
}

/** The filter is one select: open it and pick an option. */
export function pickFilter(name: string): void {
  fireEvent.click(screen.getByRole("combobox", { name: "Filter special dates" }));
  fireEvent.click(screen.getByRole("option", { name }));
}

/** The holidays start as one line under the venue's own dates; this opens them in place. */
export function planHolidays(): void {
  fireEvent.click(screen.getByRole("button", { name: /^(Plan|View) holidays$/ }));
}

/** Open a closed-date row's Remove dialog by its accessible name. */
export function openRemove(name: string | RegExp): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name }));
  return screen.getByRole("dialog");
}

/** A 409 the server sends when a change would leave bookings without service. */
export const strandedRefusal = (startTime: string) => ({
  problemDetails: {
    type: "about:blank",
    title: "Conflict",
    status: 409,
    detail: "x",
    code: "stranded-bookings",
    reservations: [{ id: "r1", startTime, partySize: 2, reason: "closed" }],
  },
});

export const NO_BOOKINGS = { reservations: 0, covers: 0, depositsHeld: 0, groups: [] };
