import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigState, ClosureSummary, DateRule } from "@mbe/types";

/**
 * The four hosts of the closure actions (Day drawer, hub Resume, Closures page, Special dates),
 * each rendered with its real hooks over a fake API client: the only thing mocked.
 */
const api = vi.hoisted(() => ({
  availability: {
    listClosures: vi.fn(),
    reopenClosure: vi.fn(),
    retryClosureRefunds: vi.fn(),
    saveConfig: vi.fn(),
    revertChange: vi.fn(),
    getConfig: vi.fn(),
    listHolidayDecisions: vi.fn(),
  },
  venueTeam: { get: vi.fn() },
  floorPlanSections: { list: vi.fn() },
}));
vi.mock("../../hooks/useApiClient.js", () => ({ useApiClient: () => api }));

import { VenueContext, type VenueContextValue } from "../../contexts/venue-context-object.js";
import type { AvailabilityScope } from "../../hooks/useAvailabilityScope.js";
import { ERROR_COPY } from "../../lib/describe-api-error.js";
import { ClosureLayerActions } from "./ClosureLayerActions.js";
import { ClosuresPanel } from "./ClosuresPanel.js";
import { ResumePauseDialog } from "./hub/ResumePauseDialog.js";
import { rule, TODAY, venue } from "./hub/hub-rows-test-helpers.js";
import { SpecialDatesTab } from "./SpecialDatesTab.js";
import type { SpecialDateRule } from "./special-dates.js";

const TIMEZONE = "America/Los_Angeles";

const VENUE = {
  selectedVenueId: "venue-1",
  selectedVenue: { id: "venue-1", ianaTimezone: TIMEZONE, currencyCode: "USD" },
  isLoading: false,
} as VenueContextValue;

const PATIO = rule("r-patio", {
  targetKind: "tables",
  sectionId: "sec-patio",
  tableIds: ["t-1"],
  startsOn: "2026-11-20",
  endsOn: "2026-11-20",
}) as SpecialDateRule;
const RANGE = rule("r-range", { startsOn: "2026-11-20", endsOn: "2026-11-22" }) as SpecialDateRule;
const PAUSE = rule("r-pause", {
  targetKind: "booking",
  bookingTypes: ["online"],
  origin: "pause",
}) as SpecialDateRule;
const LONG_PAUSE = { ...PAUSE, endsOn: "2026-11-14" } as SpecialDateRule;
const MONDAYS = rule("r-series", {
  startsOn: "2026-11-30",
  endsOn: "2027-01-25",
  repeat: { version: 1, weekdays: [1] },
});
const NOV_1 = rule("r-nov-1", { startsOn: "2026-11-01", endsOn: "2026-11-01" });
const SKIP = rule("r-skip", {
  kind: "skip",
  seriesId: "r-series",
  startsOn: "2026-12-07",
  endsOn: "2026-12-07",
});

const summary = (ruleId: string, rest: Partial<ClosureSummary> = {}): ClosureSummary => ({
  ruleId,
  total: 0,
  cancelled: 0,
  sent: 0,
  rebooked: 0,
  unreachable: 0,
  refundFailed: 0,
  refundFailures: [],
  refundPending: 0,
  ...rest,
});

const stateOf = (...rules: DateRule[]): AvailabilityConfigState => ({
  config: venue(rules),
  version: 7,
  source: "rows",
});

function renderHost(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        <VenueContext.Provider value={VENUE}>
          <ToastProvider>
            <main>{children}</main>
          </ToastProvider>
        </VenueContext.Provider>
      </QueryClientProvider>
    ),
  });
}

/** The team read answers who is looking; sections and counts answer what the dialog says. */
async function settled() {
  await waitFor(() => expect(api.venueTeam.get).toHaveBeenCalled());
  await waitFor(() => expect(api.floorPlanSections.list).toHaveBeenCalled());
}

/** A host the viewer can walk away from, while the toasts stay. */
function Leavable({ children }: { readonly children: ReactNode }) {
  const [left, setLeft] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setLeft(true)}>
        Leave
      </button>
      {!left && children}
    </>
  );
}

const asHost = () => api.venueTeam.get.mockResolvedValue({ viewerRole: "host" });

/** The dialog's Confirm waits for the counts; press it once it is ready. */
async function confirm(dialog: HTMLElement, name: string | RegExp) {
  const button = within(dialog).getByRole("button", { name });
  await waitFor(() => expect(button).not.toBeDisabled());
  fireEvent.click(button);
}

function pickDate(dialog: HTMLElement, label: string, option: string) {
  fireEvent.click(within(dialog).getByRole("combobox", { name: label }));
  fireEvent.click(screen.getByRole("option", { name: option }));
}

const reopenedWith = () => api.availability.reopenClosure.mock.calls[0]!;

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-12T18:00:00Z") });
  vi.clearAllMocks();
  api.availability.listClosures.mockResolvedValue([]);
  api.availability.reopenClosure.mockResolvedValue({ version: 8, changeId: "c", notified: 0 });
  api.availability.retryClosureRefunds.mockResolvedValue({ enqueued: 2 });
  api.availability.saveConfig.mockResolvedValue({ version: 8, changeId: "chg-save" });
  api.availability.revertChange.mockResolvedValue({ version: 9, changeId: "chg-revert" });
  api.availability.listHolidayDecisions.mockResolvedValue([]);
  api.venueTeam.get.mockResolvedValue({ viewerRole: "manager" });
  api.floorPlanSections.list.mockResolvedValue([{ id: "sec-patio", name: "Patio" }]);
});
afterEach(() => vi.useRealTimers());

describe("closure actions: the day drawer's layer", () => {
  function renderLayer(closure: SpecialDateRule) {
    const onFinished = vi.fn();
    const layer = (current: SpecialDateRule) => (
      <ClosureLayerActions
        rule={current}
        date={current.startsOn}
        venueId="venue-1"
        state={stateOf(current)}
        today={TODAY}
        waiting={false}
        reasonId="reason"
        onFinished={onFinished}
      />
    );
    const { rerender } = renderHost(layer(closure));
    /** A background reload hands the drawer the rule as it now is. */
    const reload = (changed: SpecialDateRule) => rerender(layer(changed));
    return { onFinished, reload };
  }

  it("names the section it reopens, reading the names itself (#11385)", async () => {
    renderLayer(PATIO);
    await settled();
    fireEvent.click(screen.getByRole("button", { name: /Remove closure/ }));
    const dialog = await screen.findByRole("dialog", { name: "Reopen the Patio?" });
    expect(within(dialog).getByRole("button", { name: "Reopen the Patio" })).toBeInTheDocument();
  });

  it("reopens one date of a range, then tells the drawer it is done (#11385)", async () => {
    const { onFinished } = renderLayer(RANGE);
    await settled();
    fireEvent.click(screen.getByRole("button", { name: /Remove closure/ }));
    const dialog = screen.getByRole("dialog", { name: /^Reopen/ });
    await within(dialog).findByRole("combobox", { name: "What to reopen" });
    pickDate(dialog, "What to reopen", "Sat, Nov 21");
    await confirm(dialog, "Reopen");
    await waitFor(() => expect(onFinished).toHaveBeenCalled());
    expect(reopenedWith()[1]).toBe("r-range");
    expect(reopenedWith()[5]).toBe("2026-11-21");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sends the rule as it was opened when it changes behind the dialog (#11403)", async () => {
    const { reload } = renderLayer(RANGE);
    await settled();
    fireEvent.click(screen.getByRole("button", { name: /Remove closure/ }));
    reload({ ...RANGE, endsOn: "2026-11-25" });
    await confirm(screen.getByRole("dialog", { name: /^Reopen/ }), "Reopen");
    await waitFor(() => expect(api.availability.reopenClosure).toHaveBeenCalled());
    expect(reopenedWith()[4]).toEqual({ rule: RANGE, children: [] });
  });

  it("offers a viewer who is not a Manager no date to pick", async () => {
    asHost();
    renderLayer(RANGE);
    await settled();
    fireEvent.click(screen.getByRole("button", { name: /Remove closure/ }));
    expect(
      within(screen.getByRole("dialog")).queryByRole("combobox", { name: "What to reopen" })
    ).toBeNull();
  });

  it("leaves the drawer open when the reopen is cancelled", async () => {
    const { onFinished } = renderLayer(RANGE);
    await settled();
    fireEvent.click(screen.getByRole("button", { name: /Remove closure/ }));
    fireEvent.click(screen.getByRole("button", { name: "Keep closed" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onFinished).not.toHaveBeenCalled();
  });
});

describe("closure actions: the hub's Resume", () => {
  function renderResume(pause: SpecialDateRule) {
    const onClose = vi.fn();
    renderHost(
      <ResumePauseDialog
        venueId="venue-1"
        state={stateOf(pause)}
        rule={pause}
        today={TODAY}
        onClose={onClose}
      />
    );
    return { onClose };
  }

  it("asks once, resumes the pause and closes", async () => {
    const { onClose } = renderResume(PAUSE);
    const dialog = await screen.findByRole("dialog");
    await confirm(dialog, /^Resume/);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(reopenedWith().slice(0, 3)).toEqual(["venue-1", "r-pause", false]);
    expect(await screen.findByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("tells the cancelled guests by default", async () => {
    api.availability.listClosures.mockResolvedValue([summary("r-pause", { cancelled: 3 })]);
    renderResume(PAUSE);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("checkbox")).toBeChecked();
    await confirm(dialog, /^Resume/);
    await waitFor(() => expect(api.availability.reopenClosure).toHaveBeenCalled());
    expect(reopenedWith()[2]).toBe(true);
  });

  it("closes without resuming when cancelled", async () => {
    const { onClose } = renderResume(PAUSE);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /^Keep/ }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(api.availability.reopenClosure).not.toHaveBeenCalled();
  });

  it("offers a Manager one date of a bounded pause, as the Closures page does", async () => {
    renderResume(LONG_PAUSE);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("combobox")).toBeInTheDocument();
  });

  it("resumes only the picked date of a bounded pause (#11403)", async () => {
    const { onClose } = renderResume(LONG_PAUSE);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("combobox"));
    fireEvent.click(screen.getByRole("option", { name: "Fri, Nov 13" }));
    await confirm(dialog, /^Resume/);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(reopenedWith()[1]).toBe("r-pause");
    expect(reopenedWith()[5]).toBe("2026-11-13");
  });
});

describe("closure actions: the Closures page", () => {
  function renderPanel(isManager = true) {
    const scope = {
      venueId: "venue-1",
      timezone: TIMEZONE,
      today: TODAY,
      isManager,
      refresh: vi.fn(),
      offerUndo: vi.fn(),
    } as unknown as AvailabilityScope;
    renderHost(
      <Leavable>
        <ClosuresPanel
          venueId="venue-1"
          state={stateOf(PATIO, MONDAYS, SKIP, NOV_1, PAUSE)}
          scope={scope}
        />
      </Leavable>
    );
  }

  it("names the section it reopens", async () => {
    renderPanel();
    await screen.findByText(/Patio closed/);
    await settled();
    fireEvent.click(screen.getAllByRole("button", { name: /^Reopen/ })[0]!);
    expect(screen.getByRole("dialog", { name: "Reopen the Patio?" })).toBeInTheDocument();
  });

  it("resumes a pause from its row after asking once", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Resume online booking" }));
    await confirm(screen.getByRole("dialog"), /^Resume/);
    await waitFor(() => expect(api.availability.reopenClosure).toHaveBeenCalledTimes(1));
    expect(reopenedWith().slice(0, 2)).toEqual(["venue-1", "r-pause"]);
  });

  it("retries an earlier closure's refunds and says how many it queued", async () => {
    api.availability.listClosures.mockResolvedValue([
      summary("r-nov-1", { total: 2, refundFailed: 2 }),
    ]);
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Retry refunds" }));
    await waitFor(() =>
      expect(api.availability.retryClosureRefunds).toHaveBeenCalledWith("venue-1", "r-nov-1")
    );
    expect(await screen.findByText("Refunds queued again (2)")).toBeInTheDocument();
  });

  it("keeps a failed refund retry above the list, not only in a toast (ADR-057)", async () => {
    api.availability.listClosures.mockResolvedValue([
      summary("r-nov-1", { total: 2, refundFailed: 2 }),
    ]);
    api.availability.retryClosureRefunds.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Retry refunds" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't queue the refunds");
  });

  it("restores a skipped date and offers an Undo that reverts that save", async () => {
    renderPanel();
    expect(await screen.findByRole("button", { name: /^Edit dates/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restore Mon, Dec 7" }));
    await waitFor(() => expect(api.availability.saveConfig).toHaveBeenCalled());
    expect(api.availability.saveConfig.mock.calls[0]![1]).toMatchObject({
      expectedVersion: 7,
      changes: { upsert: {}, remove: { dateRules: ["r-skip"] } },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(api.availability.revertChange).toHaveBeenCalledWith("venue-1", "chg-save", 8)
    );
  });

  it("still reverts the restore from Undo after the page is left", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Restore Mon, Dec 7" }));
    const undo = await screen.findByRole("button", { name: "Undo" });
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    fireEvent.click(undo);
    await waitFor(() =>
      expect(api.availability.revertChange).toHaveBeenCalledWith("venue-1", "chg-save", 8)
    );
  });

  it("shows why a restore was refused", async () => {
    api.availability.saveConfig.mockRejectedValue(new Error("Offline"));
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Restore Mon, Dec 7" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(ERROR_COPY.unknown.detail);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});

describe("closure actions: Special dates", () => {
  function renderTab(...rules: DateRule[]) {
    renderHost(
      <SpecialDatesTab
        venueId="venue-1"
        state={stateOf(...rules)}
        timezone={TIMEZONE}
        today={TODAY}
        onStale={vi.fn()}
        isManager
      />
    );
  }

  it("names the section it reopens without being handed the names", async () => {
    renderTab(PATIO);
    await settled();
    fireEvent.click(await screen.findByRole("button", { name: /Remove closure for/ }));
    const dialog = screen.getByRole("dialog", { name: "Reopen the Patio?" });
    expect(within(dialog).getByRole("button", { name: "Reopen the Patio" })).toBeInTheDocument();
  });

  it("offers a Manager one date of a range", async () => {
    renderTab(RANGE);
    await settled();
    fireEvent.click(await screen.findByRole("button", { name: /Remove closure for/ }));
    expect(
      await within(screen.getByRole("dialog")).findByRole("combobox", { name: "What to reopen" })
    ).toBeInTheDocument();
  });

  it("retries the refunds of a closure that still has a failed one", async () => {
    api.availability.listClosures.mockResolvedValue([
      summary("r-patio", { total: 1, refundFailed: 1 }),
    ]);
    renderTab(PATIO);
    const retry = await screen.findByRole("button", { name: "Retry refunds" });
    expect(screen.getByText("Refund failed (1)")).toBeInTheDocument();
    fireEvent.click(retry);
    await waitFor(() =>
      expect(api.availability.retryClosureRefunds).toHaveBeenCalledWith("venue-1", "r-patio")
    );
  });

  it("says why a refund retry failed", async () => {
    api.availability.listClosures.mockResolvedValue([
      summary("r-patio", { total: 1, refundFailed: 1 }),
    ]);
    api.availability.retryClosureRefunds.mockRejectedValue(new Error("Offline"));
    renderTab(PATIO);
    fireEvent.click(await screen.findByRole("button", { name: "Retry refunds" }));
    expect(await screen.findByText(ERROR_COPY.unknown.detail)).toBeInTheDocument();
  });

  it("restores a skipped date and offers Undo", async () => {
    renderTab(MONDAYS, SKIP);
    fireEvent.click(await screen.findByRole("button", { name: "Restore Mon, Dec 7" }));
    await waitFor(() => expect(api.availability.saveConfig).toHaveBeenCalled());
    const [venueId, body] = api.availability.saveConfig.mock.calls[0]!;
    expect([venueId, body.expectedVersion]).toEqual(["venue-1", 7]);
    expect(body.changes).toEqual({ upsert: {}, remove: { dateRules: ["r-skip"] } });
    expect(
      await screen.findByText("Mon, Dec 7 restored. The series closes it again.")
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(api.availability.revertChange).toHaveBeenCalledWith("venue-1", "chg-save", 8)
    );
  });
});
