import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigState, PreviewResult } from "@mbe/types";

const save = vi.hoisted(() => vi.fn());
const previewConfig = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/useAvailability.js", () => ({
  useSaveAvailabilityConfig: () => ({ mutateAsync: save, isPending: false }),
  useRevertAvailabilityChange: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({ availability: { previewConfig } }),
}));
vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));
vi.mock("../../contexts/venue-context-object.js", () => ({
  useOptionalVenue: () => ({
    selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));
import type * as Rialto from "@mattbutlerengineering/rialto";
vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<typeof Rialto>()),
  DatePicker: (props: { label: string; value: string | null; onChange: (v: string) => void }) => (
    <input
      aria-label={props.label}
      value={props.value ?? ""}
      onChange={(e) => props.onChange(e.target.value)}
    />
  ),
}));

import { ChangeRegularWeekDrawer } from "./ChangeRegularWeekDrawer.js";
import { CompareServices } from "./CompareServices.js";
import { ScheduleEditorDrawer } from "./ScheduleEditorDrawer.js";
import { UseScheduleDialog } from "./UseScheduleDialog.js";
import { fixtureConfig } from "./resolved-day-fixtures.js";

/** `PREVIEW_DEBOUNCE_MS` in AvailabilityGuestPreview.tsx: how long edits settle before previewing. */
const PREVIEW_DEBOUNCE_MS = 400;
const common = {
  venueId: "venue-1",
  timezone: "America/Los_Angeles",
  today: "2026-10-25",
  serviceDate: "2026-10-25",
};

// Collapse Rialto Select/Dialog exit springs to a single frame in jsdom so closed popovers do not
// linger past test teardown.
Object.defineProperty(window, "matchMedia", {
  writable: true,
  configurable: true,
  value: ((query: string) => ({
    matches: query === "(prefers-reduced-motion: reduce)",
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia,
});

async function advancePreviewDebounce(ms = PREVIEW_DEBOUNCE_MS) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  // Flush any 0 ms notification timers queued by TanStack Query after the debounced query resolves,
  // without advancing the clock by another millisecond.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function flushMicrotasks() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

const stateOf = (version = 7): AvailabilityConfigState => {
  const config = fixtureConfig();
  return {
    version,
    source: "rows",
    config: {
      ...config,
      assignments: [
        { id: "as-regular", scheduleId: "regular", weekdays: [2, 3, 4, 5, 6], precedence: 0 },
      ],
    },
  };
};

/** Two schedules run Lunch: Weekend and Weeknight. */
const twoSchedules = (): AvailabilityConfigState => {
  const base = stateOf();
  return {
    ...base,
    config: {
      ...base.config,
      schedules: [
        ...base.config.schedules,
        { id: "wk", name: "Weeknight", kind: "alternate", isRegular: false },
      ],
      scheduleServices: [
        ...base.config.scheduleServices,
        ...base.config.scheduleServices.map((r) => ({ ...r, id: `${r.id}-wk`, scheduleId: "wk" })),
      ],
      assignments: [
        ...base.config.assignments,
        { id: "as-wk", scheduleId: "wk", weekdays: [1], precedence: 1 },
      ],
    },
  };
};

function result(overrides: Partial<PreviewResult> = {}): PreviewResult {
  return {
    version: 7,
    days: [{ serviceDate: "2026-11-02", added: [], removed: [1350] }],
    focusDay: {
      serviceDate: "2026-11-02",
      label: "Special hours",
      scheduleId: null,
      closures: [],
      bookingOpen: { online: true, phone: true, waitlist: false },
      serviceCount: 1,
      services: [
        {
          venueServiceId: "vs-dinner",
          name: "Dinner",
          opensAt: 1020,
          lastSeatingAt: 1260,
          closesAt: 1380,
        },
      ],
    },
    stranded: {
      total: 1,
      offset: 0,
      items: [
        {
          id: "r1",
          startTime: "2026-11-03T05:30:00.000Z",
          partySize: 4,
          reason: "outside_service",
        },
      ],
    },
    ...overrides,
  };
}

function withClient(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <main>{node}</main>
      </ToastProvider>
    </QueryClientProvider>
  );
}

const lastBody = () => previewConfig.mock.calls.at(-1)?.[1];

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});
beforeEach(() => {
  // Fake only `setTimeout`/`clearTimeout` so the 400 ms preview debounce advances deterministically
  // without real-time sleeps while `setInterval`, `requestAnimationFrame` and `performance` stay
  // real for jsdom, framer-motion and Testing Library's `waitFor`.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.clearAllMocks();
  previewConfig.mockResolvedValue(result());
  save.mockResolvedValue({ version: 8, changeId: "chg" });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Change regular hours previews before saving (F-UW.2)", () => {
  const renderWeek = (state = stateOf()) =>
    render(
      withClient(
        <ChangeRegularWeekDrawer
          venueId="venue-1"
          state={state}
          today="2026-10-25"
          onStale={vi.fn()}
          onClose={vi.fn()}
        />
      )
    );
  const fill = () => {
    fireEvent.click(screen.getByRole("button", { name: "Remove service 1" }));
    const removeServiceDialog1 = screen.getByRole("alertdialog", { name: "Remove service 1?" });
    fireEvent.click(within(removeServiceDialog1).getByRole("button", { name: "Remove service 1" }));
    fireEvent.change(screen.getByLabelText("Starting"), { target: { value: "2026-11-02" } });
  };

  it("says what the preview waits for, then shows guests' view and the stranded bookings", async () => {
    renderWeek();
    expect(previewConfig).not.toHaveBeenCalled();
    expect(
      screen.getByText("Make a change to see what guests will see and which bookings it affects.")
    ).toBeInTheDocument();
    fill();
    await advancePreviewDebounce(PREVIEW_DEBOUNCE_MS - 1);
    expect(previewConfig).not.toHaveBeenCalled();
    await advancePreviewDebounce(1);
    expect(previewConfig).toHaveBeenCalledTimes(1);
    expect(screen.getByText("1 booking would fall outside these hours")).toBeInTheDocument();
    const body = lastBody();
    // 2026-11-02 is a Monday, which the Tue-Sat regular week does not run.
    expect(body.focusDate).toBe("2026-11-03");
    expect(body.scope[0]).toBe("2026-11-03");
    expect(body.scope.length).toBeGreaterThan(1);
    expect(body.draft.changes.upsert.assignments[0].weekdays).toEqual([2, 3, 4, 5, 6]);
    expect(body.draft.scopeConflicts).toBe("keep");
  });

  it("resets the debounce window when another edit arrives before 400 ms", async () => {
    renderWeek();
    fill();
    await advancePreviewDebounce(PREVIEW_DEBOUNCE_MS - 1);
    expect(previewConfig).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Starting"), { target: { value: "2026-11-09" } });
    await advancePreviewDebounce(PREVIEW_DEBOUNCE_MS - 1);
    expect(previewConfig).not.toHaveBeenCalled();
    await advancePreviewDebounce(1);
    expect(previewConfig).toHaveBeenCalledTimes(1);
    expect(lastBody().focusDate).toBe("2026-11-10");
  });

  it("does not block saving when the preview fails, and says so", async () => {
    previewConfig.mockRejectedValue(new Error("boom"));
    renderWeek();
    fill();
    await advancePreviewDebounce();
    expect(screen.getByText("Preview unavailable")).toBeInTheDocument();
    expect(screen.getByText(/You can still save/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Save/ })).toBeEnabled();
  });

  it("says when the hours moved on after the draft began, and that Save will ask for a review", async () => {
    previewConfig.mockResolvedValue(result({ version: 9 }));
    renderWeek();
    fill();
    await advancePreviewDebounce();
    expect(screen.getByText(/hours changed since you started/i)).toBeInTheDocument();
  });
});

describe("the schedule editor previews before saving (F3.2)", () => {
  it("previews an edit across every date the schedule runs", async () => {
    render(
      withClient(
        <ScheduleEditorDrawer
          {...common}
          state={stateOf()}
          mode="edit"
          sourceScheduleId="regular"
          onStale={vi.fn()}
          onClose={vi.fn()}
        />
      )
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove service 1" }));
    const removeServiceDialog1 = screen.getByRole("alertdialog", { name: "Remove service 1?" });
    fireEvent.click(within(removeServiceDialog1).getByRole("button", { name: "Remove service 1" }));
    await advancePreviewDebounce();
    expect(screen.getByText("1 booking would fall outside these hours")).toBeInTheDocument();
    // Every booking from today on: the save refuses on all of them, not only the week's dates.
    expect(lastBody().scope).toEqual({ from: "2026-10-25" });
    expect(screen.getByText(/party of 4/)).toBeInTheDocument();
  });
});

describe("Compare services previews before saving (F-X.3)", () => {
  it("previews the dates of every schedule with a changed row", async () => {
    render(withClient(<CompareServices {...common} onStale={vi.fn()} state={twoSchedules()} />));
    expect(previewConfig).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("combobox", { name: "Weeknight · Booking" }));
    fireEvent.click(screen.getByRole("option", { name: "Phone only" }));
    await advancePreviewDebounce();
    expect(screen.getByText("1 booking would fall outside these hours")).toBeInTheDocument();
    expect(lastBody().draft.changes.upsert.scheduleServices).toHaveLength(1);
    expect(lastBody().scope).toEqual({ from: "2026-10-25" });
  });
});

describe("Use seasonal hours previews before saving (F-MS)", () => {
  it("previews the chosen schedule over the selected dates", async () => {
    render(
      withClient(
        <UseScheduleDialog
          open
          venueId="venue-1"
          state={twoSchedules()}
          timezone="America/Los_Angeles"
          dates={["2026-11-02", "2026-11-09"]}
          onClose={vi.fn()}
          onFinished={vi.fn()}
        />
      )
    );
    await advancePreviewDebounce();
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText("1 booking would fall outside these hours")
    ).toBeInTheDocument();
    expect(lastBody().scope).toEqual(["2026-11-02", "2026-11-09"]);
    expect(lastBody().draft.scopeConflicts).toBe("replace");
  });
});

/** The regular week plus a schedule only a use_schedule rule reaches, and a rule on a Monday. */
const withRules = (): AvailabilityConfigState => {
  const base = stateOf();
  const dinner = base.config.scheduleServices[0]!;
  return {
    ...base,
    config: {
      ...base.config,
      schedules: [
        ...base.config.schedules,
        { id: "ruleonly", name: "Rule only", kind: "alternate", isRegular: false },
        { id: "unused", name: "Unused", kind: "alternate", isRegular: false },
      ],
      scheduleServices: [
        ...base.config.scheduleServices,
        { ...dinner, id: "ss-ruleonly", scheduleId: "ruleonly" },
        { ...dinner, id: "ss-unused", scheduleId: "unused" },
      ],
      dateRules: [
        {
          id: "rule-mon",
          kind: "use_schedule",
          targetKind: "venue",
          startsOn: "2026-10-26",
          endsOn: "2026-10-26",
          useScheduleId: "regular",
        },
        {
          id: "rule-only",
          kind: "use_schedule",
          targetKind: "venue",
          startsOn: "2026-10-30",
          endsOn: "2026-10-30",
          useScheduleId: "ruleonly",
        },
      ],
    },
  };
};

describe("dates that reach a schedule through a use_schedule rule (#7982 review)", () => {
  const editor = (scheduleId: string) =>
    render(
      withClient(
        <ScheduleEditorDrawer
          {...common}
          state={withRules()}
          mode="edit"
          sourceScheduleId={scheduleId}
          onStale={vi.fn()}
          onClose={vi.fn()}
        />
      )
    );

  it("checks bookings from today on for a schedule edit, as the save does, and starts the strip on the rule's date", async () => {
    editor("regular");
    fireEvent.click(screen.getByRole("button", { name: "Remove service 1" }));
    const removeServiceDialog1 = screen.getByRole("alertdialog", { name: "Remove service 1?" });
    fireEvent.click(within(removeServiceDialog1).getByRole("button", { name: "Remove service 1" }));
    await advancePreviewDebounce();
    expect(screen.getByText("1 booking would fall outside these hours")).toBeInTheDocument();
    expect(lastBody().scope).toEqual({ from: "2026-10-25" });
    // Monday Oct 26 is only on the schedule through the rule, and it is the first date in reach.
    expect(lastBody().focusDate).toBe("2026-10-26");
  });

  it("previews a schedule that only a use_schedule rule uses", async () => {
    editor("ruleonly");
    fireEvent.change(screen.getByLabelText(/Seasonal hours name/), {
      target: { value: "Rule only 2" },
    });
    await advancePreviewDebounce();
    expect(screen.getByText("1 booking would fall outside these hours")).toBeInTheDocument();
    expect(lastBody().focusDate).toBe("2026-10-30");
  });

  it("checks Compare's edits from today on too", async () => {
    render(withClient(<CompareServices {...common} onStale={vi.fn()} state={twoSchedules()} />));
    fireEvent.click(screen.getByRole("combobox", { name: "Weeknight · Booking" }));
    fireEvent.click(screen.getByRole("option", { name: "Phone only" }));
    await advancePreviewDebounce();
    expect(screen.getByText("1 booking would fall outside these hours")).toBeInTheDocument();
    expect(lastBody().scope).toEqual({ from: "2026-10-25" });
  });
});

describe("what the preview says when it has nothing to show (#7982 review)", () => {
  it("says the dates are missing, not that nothing changed, for a schedule nothing uses", () => {
    render(
      withClient(
        <ScheduleEditorDrawer
          {...common}
          state={withRules()}
          mode="edit"
          sourceScheduleId="unused"
          onStale={vi.fn()}
          onClose={vi.fn()}
        />
      )
    );
    fireEvent.change(screen.getByLabelText(/Seasonal hours name/), { target: { value: "Quiet" } });
    expect(screen.getByText(/No dates use this yet/)).toBeInTheDocument();
    expect(screen.queryByText(/Make a change to see/)).not.toBeInTheDocument();
  });

  it("asks for the missing fields, and keeps the party the Manager picked when one is blanked", async () => {
    render(
      withClient(
        <ChangeRegularWeekDrawer
          venueId="venue-1"
          state={stateOf()}
          today="2026-10-25"
          onStale={vi.fn()}
          onClose={vi.fn()}
        />
      )
    );
    fireEvent.change(screen.getByLabelText("Starting"), { target: { value: "2026-11-03" } });
    fireEvent.change(screen.getByLabelText("Ending"), { target: { value: "2026-11-30" } });
    fireEvent.change(screen.getByLabelText(/Seasonal hours name/), { target: { value: "Winter" } });
    expect(screen.getByText("Guest preview")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("combobox", { name: "Party" }));
    fireEvent.click(screen.getByRole("option", { name: "4" }));
    await advancePreviewDebounce();
    expect(lastBody().partySize).toBe(4);

    fireEvent.change(screen.getByLabelText(/Seasonal hours name/), { target: { value: "" } });
    expect(screen.getByText(/Fill in the required fields/)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Party" })).toHaveTextContent("4");
    previewConfig.mockClear();
    fireEvent.change(screen.getByLabelText(/Seasonal hours name/), { target: { value: "Winter" } });
    await advancePreviewDebounce();
    expect(lastBody()).toBeDefined();
    expect(lastBody().partySize).toBe(4);
  });

  it("names the overlap instead of saying fields are missing, when none are", () => {
    render(
      withClient(
        <ChangeRegularWeekDrawer
          venueId="venue-1"
          state={stateOf()}
          today="2026-10-25"
          onStale={vi.fn()}
          onClose={vi.fn()}
        />
      )
    );
    fireEvent.change(screen.getByLabelText("Starting"), { target: { value: "2026-11-03" } });
    fireEvent.change(screen.getByLabelText("Ending"), { target: { value: "2026-11-30" } });
    fireEvent.change(screen.getByLabelText(/Seasonal hours name/), { target: { value: "Winter" } });
    expect(screen.getByText("Guest preview")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add another service" }));
    const rows = screen.getAllByRole("group", { name: /^Service \d$/ });
    fireEvent.click(within(rows[2]!).getByRole("button", { name: "Brunch" }));
    const statuses = screen.getAllByRole("status").map((el) => el.textContent ?? "");
    expect(statuses.some((text) => /overlaps/.test(text))).toBe(true);
    expect(statuses.some((text) => /Fill in the required fields/.test(text))).toBe(false);
  });
});

describe("Compare's Save (#7982 review)", () => {
  it("sits below the preview, as the last element of the form (#10781)", () => {
    const { unmount } = render(
      withClient(<CompareServices {...common} onStale={vi.fn()} state={twoSchedules()} />)
    );
    fireEvent.click(screen.getByRole("combobox", { name: "Weeknight · Booking" }));
    fireEvent.click(screen.getByRole("option", { name: "Phone only" }));
    const saveButton = screen.getByRole("button", { name: "Save 1 seasonal hours" });
    const preview = screen.getByText("Guest preview");
    expect(
      preview.compareDocumentPosition(saveButton) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    unmount();
  });
});

describe("Retry in Use seasonal hours (#7982 review)", () => {
  it("keeps focus on Retry while it retries, and after it fails again", async () => {
    previewConfig.mockRejectedValue(new Error("boom"));
    render(
      withClient(
        <UseScheduleDialog
          open
          venueId="venue-1"
          state={twoSchedules()}
          timezone="America/Los_Angeles"
          dates={["2026-11-02", "2026-11-09"]}
          onClose={vi.fn()}
          onFinished={vi.fn()}
        />
      )
    );
    await advancePreviewDebounce();
    const retry = screen.getByRole("button", { name: "Retry" });
    retry.focus();
    let fail: (e: Error) => void = () => {};
    previewConfig.mockImplementationOnce(
      () => new Promise((_, reject) => (fail = reject as (e: Error) => void))
    );
    fireEvent.click(retry);
    await flushMicrotasks();
    expect(previewConfig).toHaveBeenCalledTimes(2);
    expect(retry).toBeInTheDocument();
    expect(document.activeElement).toBe(retry);
    await act(async () => fail(new Error("boom again")));
    const again = screen.getByRole("button", { name: "Retry" });
    expect(document.activeElement).toBe(again);
  });
});

describe("Use seasonal hours has no review step, so it does not promise one (#7982 review)", () => {
  it("says the hours moved on without saying Save will ask for a review", async () => {
    previewConfig.mockResolvedValue(result({ version: 9 }));
    render(
      withClient(
        <UseScheduleDialog
          open
          venueId="venue-1"
          state={twoSchedules()}
          timezone="America/Los_Angeles"
          dates={["2026-11-02", "2026-11-09"]}
          onClose={vi.fn()}
          onFinished={vi.fn()}
        />
      )
    );
    await advancePreviewDebounce();
    expect(screen.getByText(/hours changed since you started/i)).toBeInTheDocument();
    expect(screen.queryByText(/ask you to review/i)).not.toBeInTheDocument();
  });
});
