import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, within } from "@testing-library/react";
import { StrictMode, type ComponentProps } from "react";
import type * as RialtoModule from "@mattbutlerengineering/rialto";
import { LaunchStep } from "./LaunchStep";
import type { BasicInfoData } from "./BasicInfoStep.js";
import type { LocationTimeData } from "./LocationTimeStep.js";
import type { SettingsData } from "./SettingsStep.js";
import { EMPTY_FLOOR_PLAN_DRAFT, type FloorPlanDraft } from "./floor-plan-draft.js";
import { draftFromTemplate } from "./floor-plan-templates.js";
import { INITIAL_LAUNCH_PROGRESS, type LaunchProgress } from "./launch-sequence.js";
import { draftService } from "../availability/quick-setup-demo.fixture.js";
import type { QuickSetupDraft } from "../availability/quick-setup-draft.js";

// The Guest preview's tables read is switched off in the wizard (no venue yet); keep it inert here.
vi.mock("../../hooks/useTableCombinations.js", () => ({
  useTableCombinations: () => ({ data: [] }),
}));
vi.mock("../../hooks/useTables.js", () => ({
  useTables: () => ({ data: undefined, isLoading: false, error: null, refetch: vi.fn() }),
}));

// Button/Card/Text/Stack keep the pre-existing shallow mocks so the tests
// written against them stay unaffected; StatusLED/Progress/Alert (pulled in
// via LaunchStagePanel/ErrorRetryBanner) come through real, matching
// LaunchStagePanel.test.tsx's own convention of exercising them for real.
vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => {
  const actual = await importOriginal<typeof RialtoModule>();
  return {
    ...actual,
    Button: ({
      children,
      onClick,
      disabled,
    }: {
      children: React.ReactNode;
      onClick?: () => void;
      disabled?: boolean;
    }) => (
      <button onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
    Card: ({ children, title }: { children: React.ReactNode; title?: string }) => (
      <div>
        {title && <h2>{title}</h2>}
        {children}
      </div>
    ),
    Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
    Stack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  };
});

const basicInfo: BasicInfoData = {
  name: "The Grand Cafe",
  slug: "the-grand-cafe",
  venueGroupId: "",
};
const locationTime: LocationTimeData = { ianaTimezone: "America/New_York", currencyCode: "USD" };
const hoursDraft: QuickSetupDraft = {
  days: [1],
  services: [draftService("s1", "Dinner", ["17:00", "21:15", "22:00"])],
};
const settings: SettingsData = {
  defaultReservationDuration: "",
  maxPartySize: "",
  advanceBookingDays: "",
};

const RESTAURANT_DRAFT: FloorPlanDraft = draftFromTemplate("fine-dining", "cozy");
const BLANK_DRAFT: FloorPlanDraft = draftFromTemplate("blank", "cozy");

function mockMatchMedia(prefersReducedMotion: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: prefersReducedMotion,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function renderLaunchStep(overrides: Partial<ComponentProps<typeof LaunchStep>> = {}) {
  const onLaunch = vi.fn().mockResolvedValue(undefined);
  const onCelebrationDone = vi.fn();
  const props: ComponentProps<typeof LaunchStep> = {
    basicInfo,
    locationTime,
    hoursDraft,
    settings,
    onLaunch,
    onCelebrationDone,
    ...overrides,
  };
  render(<LaunchStep {...props} />);
  return { onLaunch, onCelebrationDone };
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("LaunchStep", () => {
  beforeEach(() => {
    mockMatchMedia(false);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders the review summary of entered data", () => {
    renderLaunchStep();

    expect(screen.getByText("The Grand Cafe")).toBeTruthy();
    expect(screen.getByText(/\/v\/the-grand-cafe$/)).toBeTruthy();
    expect(screen.getByText("America/New_York")).toBeTruthy();
    expect(screen.getByText("USD")).toBeTruthy();
    expect(screen.getByText("Launch Venue")).toBeTruthy();
  });

  it("reviews the hours as the Guest preview the hours step showed: service, first and last seating", () => {
    renderLaunchStep();

    const strip = screen.getByRole("complementary", { name: "Guest preview" });
    expect(within(strip).getByRole("listitem", { name: /^Monday:/ })).toHaveTextContent(
      "Dinner 5:00 PM – 9:15 PM"
    );
    expect(within(strip).getByRole("listitem", { name: /^Tuesday:/ })).toHaveTextContent("Closed");
    expect(screen.queryByText(/17:00/)).toBeNull();
  });

  it("says under the Guest preview where these hours are changed after launch", () => {
    renderLaunchStep();

    expect(screen.getByText("Change these later in Availability → Regular hours.")).toBeTruthy();
  });

  it("prints the service's own defaults for blank settings: no limit ahead, a party of 8", () => {
    renderLaunchStep();
    expect(screen.getByText(/^No limit/)).toBeTruthy();
    expect(screen.queryByText("30 days")).toBeNull();
    expect(screen.getByText(/^8 guests/)).toBeTruthy();
    expect(screen.queryByText(/12 guests/)).toBeNull();
  });

  it("calls onLaunch when the Launch button is clicked", async () => {
    const { onLaunch } = renderLaunchStep();

    fireEvent.click(screen.getByText("Launch Venue"));
    await flushMicrotasks();

    expect(onLaunch).toHaveBeenCalledOnce();
  });

  it("ignores synchronous double-clicks on Launch Venue while launch is in flight and allows retry after failure", async () => {
    let rejectFirst!: (reason?: unknown) => void;
    const firstAttempt = new Promise<void>((_, reject) => {
      rejectFirst = reject;
    });
    const onLaunch = vi
      .fn()
      .mockImplementationOnce(() => firstAttempt)
      .mockResolvedValueOnce(undefined);
    renderLaunchStep({ onLaunch });

    const button = screen.getByRole("button", { name: "Launch Venue" });
    act(() => {
      button.click();
      button.click();
    });

    expect(onLaunch).toHaveBeenCalledTimes(1);

    rejectFirst(new Error("boom"));
    await flushMicrotasks();

    fireEvent.click(screen.getByRole("button", { name: "Launch Venue" }));
    await flushMicrotasks();
    expect(onLaunch).toHaveBeenCalledTimes(2);
  });

  it("shows the celebration state after a successful launch, then calls onCelebrationDone", async () => {
    vi.useFakeTimers();
    const { onCelebrationDone } = renderLaunchStep();

    fireEvent.click(screen.getByText("Launch Venue"));
    await flushMicrotasks();

    expect(screen.getByText("Your venue is live — add tables next")).toBeTruthy();
    expect(onCelebrationDone).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    expect(onCelebrationDone).not.toHaveBeenCalled();
    expect(screen.getByText(/\/v\/the-grand-cafe$/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onCelebrationDone).toHaveBeenCalledOnce();
  });

  it("unfolds the new venue's summary on the celebration (#11273)", async () => {
    vi.useFakeTimers();
    renderLaunchStep();

    fireEvent.click(screen.getByText("Launch Venue"));
    await flushMicrotasks();

    const keepsake = within(screen.getByRole("group", { name: "The Grand Cafe" }));
    expect(keepsake.getByText("America/New_York")).toBeTruthy();
    expect(keepsake.getByText(/8 guests/)).toBeTruthy();
  });

  it("labels the keepsake's party size 'Largest party online', not 'Settings' (#11308)", async () => {
    vi.useFakeTimers();
    renderLaunchStep();

    fireEvent.click(screen.getByText("Launch Venue"));
    await flushMicrotasks();

    const keepsake = within(screen.getByRole("group", { name: "The Grand Cafe" }));
    expect(keepsake.getByText("Largest party online")).toBeTruthy();
    expect(keepsake.queryByText("Settings")).toBeNull();
  });

  it("offers 'Run a Friday night' on the celebration and hands off to it instead of the timer", async () => {
    vi.useFakeTimers();
    const onRehearse = vi.fn();
    const { onCelebrationDone } = renderLaunchStep({ onRehearse });

    expect(screen.queryByRole("button", { name: "Run a Friday night" })).toBeNull();
    fireEvent.click(screen.getByText("Launch Venue"));
    await flushMicrotasks();

    fireEvent.click(screen.getByRole("button", { name: "Run a Friday night" }));
    expect(onRehearse).toHaveBeenCalledOnce();

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(onCelebrationDone).not.toHaveBeenCalled();
  });

  it("skips the long celebration delay under prefers-reduced-motion but still shows the success state", async () => {
    mockMatchMedia(true);
    vi.useFakeTimers();
    const { onCelebrationDone } = renderLaunchStep();

    fireEvent.click(screen.getByText("Launch Venue"));
    await flushMicrotasks();

    expect(screen.getByText("Your venue is live — add tables next")).toBeTruthy();
    expect(onCelebrationDone).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(500);
    });

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onCelebrationDone).toHaveBeenCalledOnce();
  });

  it("percent-encodes an unusual slug in the reveal URL", async () => {
    vi.useFakeTimers();
    renderLaunchStep({ basicInfo: { ...basicInfo, slug: "café" } });

    fireEvent.click(screen.getByText("Launch Venue"));
    await flushMicrotasks();
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    expect(screen.getByText(/\/v\/caf%C3%A9$/)).toBeTruthy();
  });

  it("does not celebrate when onLaunch rejects", async () => {
    const onLaunch = vi.fn().mockRejectedValue(new Error("Slug already taken"));
    const { onCelebrationDone } = renderLaunchStep({ onLaunch });

    fireEvent.click(screen.getByText("Launch Venue"));
    await flushMicrotasks();

    expect(screen.queryByText("Your venue is live — add tables next")).toBeNull();
    expect(onCelebrationDone).not.toHaveBeenCalled();
  });

  it("celebration copy reads 'live with N tables' when the launched draft has tables", async () => {
    vi.useFakeTimers();
    renderLaunchStep({ floorPlan: RESTAURANT_DRAFT });

    fireEvent.click(screen.getByText("Launch Venue"));
    await flushMicrotasks();

    expect(
      screen.getByText(`Your venue is live with ${RESTAURANT_DRAFT.tables.length} tables`)
    ).toBeTruthy();
  });

  // The review picture is projected from the draft, never rebuilt from the
  // template (#7256 follow-up): the count beside it comes from draft.tables, so
  // a rebuild would show a deleted table and a moved one at its old position
  // while the text disagreed. Every other case here uses a pristine
  // draftFromTemplate(...), which is why a rebuild looked correct.
  it("previews the operator's edited draft, not a rebuild of its template", () => {
    const moved = RESTAURANT_DRAFT.tables[0]!;
    const removed = RESTAURANT_DRAFT.tables[1]!;
    const edited: FloorPlanDraft = {
      ...RESTAURANT_DRAFT,
      tables: [{ ...moved, x: moved.x + 120 }, ...RESTAURANT_DRAFT.tables.slice(2)],
      pristine: false,
    };

    renderLaunchStep({ floorPlan: edited });

    const previewed = document.querySelectorAll('[data-preview="table"]');
    expect(previewed).toHaveLength(RESTAURANT_DRAFT.tables.length - 1);

    const ids = [...previewed].map((node) => node.getAttribute("data-preview-id"));
    // The deleted table is gone from the picture, not just from the count.
    expect(ids).not.toContain(removed.localId);
    expect(ids).toContain(moved.localId);

    // And the moved table is drawn at its new position: the preview places
    // tables as a percentage of the room's canvas, so a +120 shift on a
    // 800-wide room moves it +15%.
    const movedNode = [...previewed].find(
      (node) => node.getAttribute("data-preview-id") === moved.localId
    ) as HTMLElement;
    const pristineLeft = (moved.x / RESTAURANT_DRAFT.width) * 100;
    expect(parseFloat(movedNode.style.left)).toBeGreaterThan(pristineLeft);
  });

  it("renders no fifth card when templateId is null (pre-#4761 default)", () => {
    renderLaunchStep();

    expect(screen.queryByText("Floor Plan")).toBeNull();
  });

  it("renders the Floor Plan review card for a chosen room", () => {
    const seats = RESTAURANT_DRAFT.tables.reduce((sum, table) => sum + table.capacity, 0);
    renderLaunchStep({ floorPlan: RESTAURANT_DRAFT });

    expect(screen.getByText("Floor Plan")).toBeTruthy();
    expect(screen.getByText("Layout")).toBeTruthy();
    expect(screen.getByText("Fine Dining")).toBeTruthy();
    expect(screen.getByText(RESTAURANT_DRAFT.planName)).toBeTruthy();
    expect(
      screen.getByText(`${RESTAURANT_DRAFT.tables.length} tables · ${seats} seats`)
    ).toBeTruthy();
  });

  it("renders the empty-tables copy for a Blank draft", () => {
    renderLaunchStep({ floorPlan: BLANK_DRAFT });

    expect(
      screen.getByText("No tables — your Timeline stays empty until you add some")
    ).toBeTruthy();
  });

  it("collapses the review and mounts LaunchStagePanel once the sequence has started, leaving Launch mounted-and-disabled", () => {
    const launch: LaunchProgress = { ...INITIAL_LAUNCH_PROGRESS, inFlightStage: "venue" };
    renderLaunchStep({ floorPlan: EMPTY_FLOOR_PLAN_DRAFT, launch });

    expect(screen.getByText('Launching "The Grand Cafe"')).toBeTruthy();
    expect(screen.getByLabelText("Launch progress")).toBeTruthy();
    expect(screen.queryByText("Basic Information")).toBeNull();

    const launchButton = screen.getByText("Launch Venue") as HTMLButtonElement;
    expect(launchButton.disabled).toBe(true);
  });

  it("removes the Launch button and shows ErrorRetryBanner after a failure, wiring Retry to onRetry", () => {
    const launch: LaunchProgress = {
      ...INITIAL_LAUNCH_PROGRESS,
      venueId: "venue-1",
      failedStage: "tables",
      errorMessage: "Stopped at table 7 of 14",
    };
    const onRetry = vi.fn();
    renderLaunchStep({ launch, onRetry });

    expect(screen.queryByRole("button", { name: "Launch Venue" })).toBeNull();
    expect(screen.getByText("Stopped at table 7 of 14")).toBeTruthy();

    fireEvent.click(screen.getByText("Retry"));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("resume lead reads 'Your venue is saved. Retry picks up at Tables.' for a tables-stage failure", () => {
    const launch: LaunchProgress = {
      ...INITIAL_LAUNCH_PROGRESS,
      venueId: "venue-1",
      failedStage: "tables",
      errorMessage: "Stopped at table 7 of 14",
    };
    renderLaunchStep({ launch, onRetry: vi.fn() });

    expect(screen.getByText("Your venue is saved. Retry picks up at Tables.")).toBeTruthy();
  });

  it("resume lead reads exactly 'Retry picks up at Venue.' for a venue-stage failure — no saved-venue sentence", () => {
    const launch: LaunchProgress = {
      ...INITIAL_LAUNCH_PROGRESS,
      failedStage: "venue",
      errorMessage: "Couldn't create the venue",
    };
    renderLaunchStep({ launch, onRetry: vi.fn() });

    expect(screen.getByText("Retry picks up at Venue.")).toBeTruthy();
    expect(screen.queryByText(/Your venue is saved/)).toBeNull();
  });

  it("shows the message with no Retry when the account may not create another venue (#9942)", () => {
    const launch: LaunchProgress = {
      ...INITIAL_LAUNCH_PROGRESS,
      failedStage: "venue",
      errorKind: "venueNotPermitted",
      errorMessage: "Your account already manages a venue.",
    };
    renderLaunchStep({ launch, onRetry: vi.fn() });

    expect(screen.getByRole("alert").textContent).toContain(
      "Your account already manages a venue."
    );
    expect(screen.queryByText("Retry")).toBeNull();
    expect(screen.queryByText(/Retry picks up at/)).toBeNull();
  });

  it("does not render ErrorRetryBanner when onRetry is not provided, even with a failedStage", () => {
    const launch: LaunchProgress = {
      ...INITIAL_LAUNCH_PROGRESS,
      failedStage: "venue",
      errorMessage: "Couldn't create the venue",
    };
    renderLaunchStep({ launch });

    expect(screen.queryByText("Retry")).toBeNull();
    expect(screen.queryByText(/Retry picks up at/)).toBeNull();
  });

  // StrictMode's dev-only mount -> unmount -> remount runs the effect cleanup once
  // without recreating refs; the unmountedRef reset on mount keeps handleLaunch live (#5017).
  it("survives StrictMode double-invoked effects: celebrates and hands off exactly once", async () => {
    vi.useFakeTimers();
    const onLaunch = vi.fn().mockResolvedValue(undefined);
    const onCelebrationDone = vi.fn();
    render(
      <StrictMode>
        <LaunchStep
          basicInfo={basicInfo}
          locationTime={locationTime}
          hoursDraft={hoursDraft}
          settings={settings}
          onLaunch={onLaunch}
          onCelebrationDone={onCelebrationDone}
        />
      </StrictMode>
    );

    fireEvent.click(screen.getByText("Launch Venue"));
    await flushMicrotasks();

    expect(onLaunch).toHaveBeenCalledOnce();
    expect(screen.getByText("Your venue is live — add tables next")).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onCelebrationDone).toHaveBeenCalledOnce();
  });
});
