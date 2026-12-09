import { expect, vi, type Mock } from "vitest";
import { act, fireEvent, render, screen, waitFor, type RenderResult } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { QueryClient } from "@tanstack/react-query";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type {
  AvailabilityConfigState,
  ClosureImpact,
  DateRule,
  FloorPlanSection,
} from "@mbe/types";
import { CloseDialog } from "./CloseDialog.js";
import { chooseWhat, chooseWhen } from "./close-dialog-test-helpers.js";
import { apiWrapper, fakeApi, flushPending, resetFakeApi } from "./closure-api-test-helpers.js";
import { fixtureConfig } from "./resolved-day-fixtures.js";

/**
 * Runs the CloseDialog tests on its real closure hooks over the fake API client. A test file mocks
 * `hooks/useApiClient.js` to return `fakeApi`, `useAuth`, and `useRefreshAvailability` (its own
 * `refresh` spy), calls `resetHarness()` before each case, and answers the impact lookup with
 * `setImpact`. Reads and saves reach the API a turn later than a mocked hook did, so every
 * helper here waits for them (`settle`) before a test looks at the screen.
 */
export const DATE = "2026-12-24";

export const NO_BOOKINGS: ClosureImpact = {
  reservations: 0,
  covers: 0,
  depositsHeld: 0,
  groups: [],
};

export const IMPACT: ClosureImpact = {
  reservations: 14,
  covers: 52,
  depositsHeld: 3,
  groups: [
    {
      groupKey: `${DATE}:closed`,
      date: DATE,
      kind: "closed",
      covers: 52,
      depositsHeld: 3,
      reservations: Array.from({ length: 14 }, (_, i) => ({
        id: `r${i}`,
        startTime: `${DATE}T17:30:00Z`,
        endTime: `${DATE}T19:00:00Z`,
        partySize: 4,
        guestName: `Guest ${i + 1}`,
        deposit: null,
        runsIntoClosure: false,
      })),
    },
  ],
};

export const SAVED = {
  ruleId: "rule",
  version: 8,
  changeId: "c",
  outcomes: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
};

const STATE: AvailabilityConfigState = {
  config: fixtureConfig(),
  version: 7,
  source: "rows",
};

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
let queries = newClient();

/** The impact lookup answers `impact` for every rule. */
export function setImpact(impact: ClosureImpact): void {
  fakeApi.availability.getClosureImpact.mockResolvedValue(impact);
}

/** Close on several dates: each rule is answered by its own start date. */
export function setImpactByDate(byDate: Record<string, ClosureImpact>): void {
  fakeApi.availability.getClosureImpact.mockImplementation(
    async (_venueId: string, rule: DateRule) => byDate[rule.startsOn] ?? NO_BOOKINGS
  );
}

/**
 * Answers `impact` for the first rule it is asked about and never answers any other: a rule that
 * changes (a new id included) is a new query with no data yet, as in react-query.
 */
export function setImpactForFirstRuleOnly(impact: ClosureImpact): void {
  let first: string | null = null;
  fakeApi.availability.getClosureImpact.mockImplementation((_venueId: string, rule: DateRule) => {
    const key = JSON.stringify(rule);
    first ??= key;
    return key === first ? Promise.resolve(impact) : new Promise(() => {});
  });
}

export function resetHarness(): void {
  resetFakeApi();
  queries = newClient();
  fakeApi.floorPlanSections.list.mockResolvedValue([
    { id: "sec-bar", name: "Bar" } as FloorPlanSection,
  ]);
  setImpact(IMPACT);
}

/** Waits for every read to answer, and for the screen to take the answers. */
export async function settle(): Promise<void> {
  await waitFor(() => expect(queries.isFetching()).toBe(0));
  await flushPending();
}

export function dialogElement(
  state: AvailabilityConfigState = STATE,
  onClose: () => void = vi.fn(),
  extra: Partial<React.ComponentProps<typeof CloseDialog>> = {}
) {
  return (
    <MemoryRouter>
      <ToastProvider>
        <main>
          <CloseDialog
            venueId="venue-1"
            state={state}
            timezone="America/Los_Angeles"
            today="2026-12-01"
            initialDate={DATE}
            onClose={onClose}
            {...extra}
          />
        </main>
      </ToastProvider>
    </MemoryRouter>
  );
}

export async function renderDialog(
  extra: Partial<React.ComponentProps<typeof CloseDialog>> = {}
): Promise<RenderResult & { readonly onClose: () => void }> {
  const { state, onClose = vi.fn(), ...rest } = extra;
  const view = render(dialogElement(state, onClose, rest), {
    wrapper: apiWrapper(queries),
  });
  await settle();
  return { ...view, onClose };
}

/** What `fn` (a createClosure / createClosures mock) was sent: venue, body and attempt key. */
export function sent<B = SentClosure>(fn: Mock): { idempotencyKey: string; body: B }[] {
  return fn.mock.calls.map(([, body, idempotencyKey]) => ({ body, idempotencyKey }));
}

export type SentClosure = {
  expectedVersion: number;
  rule: DateRule & { id: string };
  decisions: { groupKey: string; action: string; reservationIds?: string[] }[];
};

/** Picks a When kind, then lets the new impact lookup answer. */
export async function whenIs(name: string): Promise<void> {
  chooseWhen(name);
  await settle();
}

/** Picks a What kind, then lets the new impact lookup answer. */
export async function whatIs(name: string): Promise<void> {
  chooseWhat(name);
  await settle();
}

/** Picks To in the open Range or Repeats form: it starts empty and its calendar opens on From's month. */
export async function pickTo(date: string): Promise<void> {
  fireEvent.click(screen.getByRole("combobox", { name: "To" }));
  fireEvent.click(
    Array.from(document.querySelectorAll<HTMLElement>(`[data-date="${date}"]`)).at(-1)!
  );
  await settle();
}

/** The picker that was open has closed, so the next one's controls are the only ones on screen. */
export const pickerClosed = () =>
  waitFor(() => expect(screen.queryByRole("button", { name: /next month/i })).toBeNull());

/** Drops what the impact lookups cached, so the next render asks again and has no answer yet. */
export function dropImpactAnswers(): void {
  act(() => queries.removeQueries({ queryKey: ["closureImpact"] }));
}
