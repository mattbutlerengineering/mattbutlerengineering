import { useEffect, type ReactNode } from "react";
import { openCopyToOtherDays } from "../../test/copy-hours.js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigState } from "@mbe/types";

const api = vi.hoisted(() => ({
  availability: {
    saveConfig: vi.fn(),
    revertChange: vi.fn(),
    createClosure: vi.fn(),
    createClosures: vi.fn(),
    reopenClosure: vi.fn(),
    setTonight: vi.fn(),
    endTonight: vi.fn(),
  },
}));
vi.mock("../../hooks/useApiClient.js", () => ({ useApiClient: () => api }));
vi.mock("./AvailabilityGuestPreview.js", () => ({ AvailabilityGuestPreview: () => null }));
vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));

import {
  useRevertAvailabilityChange,
  useSaveAvailabilityConfig,
} from "../../hooks/useAvailability.js";
import { useCreateClosure, useCreateClosures, useReopenClosure } from "../../hooks/useClosures.js";
import { useEndTonight, useSetTonight } from "../../hooks/useTonight.js";
import { SpecialHoursEditDrawer } from "./SpecialHoursEditDrawer.js";
import {
  EARLY_DINNER,
  FIXTURE_DATE,
  FIXTURE_TIMEZONE,
  fixtureConfig,
} from "./resolved-day-fixtures.js";

const WAIT = "Edit once the newest hours have loaded.";
/** `RELOAD_OFFER_AFTER_MS` in AvailabilityDayDrawer.tsx: the hold's age when it offers a reload. */
const HOLD_OFFER_MS = 2000;
const SAVED = { version: 5, changeId: "chg-5" };

/**
 * `copyToFriday` (below) closes the "Copy hours to other days" Dialog on every call, and that
 * exit is a real spring in jsdom (~0.75 s to unmount) unless the device prefers reduced motion —
 * the one signal `useMotionPreset()` reads to collapse it to a single frame. `copyToFriday` runs
 * in nearly every test in this file, so reduced motion is the default here; the animation itself
 * still gets exercised once, under normal motion, in "the Copy dialog's close animation" below.
 */
function matchMediaStub(reducedMotion: boolean) {
  return ((query: string) => ({
    matches: query === "(prefers-reduced-motion: reduce)" && reducedMotion,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

Object.defineProperty(window, "matchMedia", {
  writable: true,
  configurable: true,
  value: matchMediaStub(true),
});

/** The saved version outlives every drawer, so each test has a venue of its own. */
let venue = 0;
const nextVenue = () => `venue-hold-${++venue}`;

/** Runs one version-moving mutation on mount, the way a surface outside the drawer would. */
function Saves(props: { readonly run: () => Promise<unknown> }) {
  const { run } = props;
  useEffect(() => {
    void run().catch(() => undefined);
    // Once: this stands for one save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

describe("the hold after the Manager's own save", () => {
  let client: QueryClient;
  let venueId: string;

  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    // Faked down to the timer kinds the hold's own `setTimeout` uses. `shouldAdvanceTime` keeps
    // even those ticking in real time, so findBy's polling and react-query still fire on their
    // own; only the helpers below jump ahead.
    //
    // `setInterval`/`clearInterval` must stay real, and vitest's default `toFake` set — which
    // includes them — breaks this file: the first test passes and every later one leaves the
    // Copy dialog half-faded in the DOM and focus unmoved, so `copyToFriday`'s wait for both
    // times out (17 of 25 failed). jsdom drives `requestAnimationFrame` and its focus fixup from
    // one module-scope `setInterval` handle (`jsdom/lib/jsdom/browser/Window.js`,
    // `renderingUpdateNodejsInterval`), `scheduleRenderingUpdate()` is a no-op while that handle
    // is non-null, and the only `clearInterval` for it sits inside the callback. Faked, the
    // handle is created on the fake clock, `vi.useRealTimers()` discards that clock without the
    // callback ever running again, and the handle stays non-null for the rest of the file: no
    // animation frame is ever drained again, so framer-motion's exit on the Dialog never
    // completes. `requestAnimationFrame` and `performance` stay real for the same reason —
    // jsdom passes `performance.now()` into those callbacks.
    vi.useFakeTimers({
      shouldAdvanceTime: true,
      toFake: ["setTimeout", "clearTimeout", "Date"],
    });
    vi.clearAllMocks();
    client = new QueryClient();
    venueId = nextVenue();
    for (const fn of Object.values(api.availability)) fn.mockResolvedValue(SAVED);
    api.availability.createClosures.mockResolvedValue({ version: 5, results: [] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const state = (version: number): AvailabilityConfigState => ({
    config: fixtureConfig(EARLY_DINNER),
    version,
    source: "rows",
  });

  function tree(
    props: {
      readonly version?: number;
      readonly reloadError?: string | null;
      readonly onStale?: () => void;
      readonly children?: ReactNode;
    } = {}
  ) {
    return (
      <QueryClientProvider client={client}>
        <ToastProvider>
          <main>
            {props.children}
            <SpecialHoursEditDrawer
              venueId={venueId}
              state={state(props.version ?? 4)}
              timezone={FIXTURE_TIMEZONE}
              today="2026-10-28"
              date={FIXTURE_DATE}
              reloadError={props.reloadError ?? null}
              onStale={props.onStale ?? vi.fn()}
              onClose={vi.fn()}
            />
          </main>
        </ToastProvider>
      </QueryClientProvider>
    );
  }

  const edit = () => screen.getByRole("button", { name: "Edit Lunch" });
  /**
   * The button appears only once the hold has lasted `HOLD_OFFER_MS`. Jumps that on fake time
   * instead of sleeping it: the 11 calls below, plus the one explicit sleep, spent ~12 of this
   * file's 34 seconds asleep (the hold starts during `copyToFriday`, so each call only ever
   * waited the remainder), on the CI leg that sets the critical path (#10009).
   */
  const findReload = async () => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HOLD_OFFER_MS);
    });
    const button = await screen.findByRole("button", { name: "Reload hours" }, { timeout: 3000 });
    // The button is in the DOM when its commit lands, but the focus hook's effect for that commit
    // runs after. React runs a pending effect before the next render, so a test that moves focus
    // first has that effect read the focus it just made, and spend the claim the hook is holding
    // for the click: the hold then ends with nowhere to send focus. Let it run before going on.
    await act(async () => {});
    return button;
  };

  async function copyToFriday() {
    const dialog = await openCopyToOtherDays();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Saturday" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy to Sat" }));
    // Testing Library's `waitFor`, not vitest's: vitest's polls real time AND spends 50 ms of
    // fake time per poll, so it would burn the hold's own clock here and leave the age guard in
    // "offers no reload during a normal reload" with almost no margin. This one polls on the
    // unfaked `setInterval` and moves no fake time, so only the jumps below do.
    await waitFor(() => expect(edit()).toHaveAttribute("aria-disabled", "true"));
    await act(async () => {
      await Promise.resolve();
    });
    // The Dialog hands focus back to the control that opened it in an animation frame after it
    // closes. Until that frame has passed, focus is still on its way, and a test that moves focus
    // now races it. Wait for the dialog to be gone and for focus to have landed.
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /Copy .* to other days/ })
      ).not.toBeInTheDocument();
      expect(edit()).toHaveFocus();
    });
  }

  /** Focuses the button as it is now: one found earlier may have been replaced since. */
  async function focusReload() {
    await findReload();
    screen.getByRole("button", { name: "Reload hours" }).focus();
  }

  it("shows a failed reload with Retry on the Special dates drawer", async () => {
    const onStale = vi.fn();
    const view = render(tree({ onStale }));
    await copyToFriday();
    view.rerender(tree({ onStale, reloadError: "Network down" }));
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" }));
    expect(onStale).toHaveBeenCalledTimes(1);
  });

  it("offers a reload when no failure explains the hold, so an older read cannot lock Edit", async () => {
    const onStale = vi.fn();
    render(tree({ onStale }));
    await copyToFriday();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(await findReload());
    expect(onStale).toHaveBeenCalledTimes(1);
  });

  it("offers no reload during a normal reload: only once the hold has lasted", async () => {
    render(tree());
    // The hold starts after this mark, so time since it is an upper bound on the hold's age. On a
    // loaded runner the steps below can outlast the 2 s offer delay; a button that then appears
    // is correct, so "no reload yet" is only asserted while the hold is provably still young.
    // `Date.now()` is the faked clock the hold's own timer runs on, so it counts both real time
    // and the jumps below; `performance.now()` is real time only and would understate the age.
    const startedAt = Date.now();
    const provablyYoung = (marginMs: number) => Date.now() - startedAt < HOLD_OFFER_MS - marginMs;
    await copyToFriday();
    if (provablyYoung(0)) {
      expect(screen.queryByRole("button", { name: "Reload hours" })).not.toBeInTheDocument();
    }
    const wellIntoTheHoldMs = 1000;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(wellIntoTheHoldMs);
    });
    if (provablyYoung(0)) {
      expect(screen.queryByRole("button", { name: "Reload hours" })).not.toBeInTheDocument();
    }
    await findReload();
  });

  it("keeps Copy above everything the hold adds, so no control moves under a pointer", async () => {
    render(tree());
    const copy = screen.getByRole("button", { name: "Copy hours…" });
    await copyToFriday();
    const reload = await findReload();
    const after = (el: Element) =>
      copy.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING;
    expect(after(reload)).toBeTruthy();
    expect(after(screen.getByText(WAIT))).toBeTruthy();
  });

  it("moves focus to Edit when a click on Reload hours ends the hold", async () => {
    const onStale = vi.fn();
    const view = render(tree({ onStale }));
    await copyToFriday();
    await focusReload();
    fireEvent.click(screen.getByRole("button", { name: "Reload hours" }));
    view.rerender(tree({ onStale, version: 5 }));
    expect(screen.queryByRole("button", { name: "Reload hours" })).not.toBeInTheDocument();
    expect(edit()).toHaveFocus();
  });

  describe("focus after a click on Reload hours has moved on (#7979)", () => {
    it("stays on the control it moved to, inside the drawer", async () => {
      const onStale = vi.fn();
      const view = render(tree({ onStale }));
      await copyToFriday();
      await focusReload();
      fireEvent.click(screen.getByRole("button", { name: "Reload hours" }));
      screen.getByRole("button", { name: "Copy hours…" }).focus();
      view.rerender(tree({ onStale, version: 5 }));
      expect(screen.getByRole("button", { name: "Copy hours…" })).toHaveFocus();
    });

    it("stays in a field outside the drawer, where the Manager is typing", async () => {
      const onStale = vi.fn();
      const field = <input aria-label="Guest message" />;
      const view = render(tree({ onStale, children: field }));
      await copyToFriday();
      await focusReload();
      fireEvent.click(screen.getByRole("button", { name: "Reload hours" }));
      screen.getByLabelText("Guest message").focus();
      view.rerender(tree({ onStale, version: 5, children: field }));
      expect(screen.getByLabelText("Guest message")).toHaveFocus();
    });

    it("is not taken later, if focus came and went before the hold ended", async () => {
      const onStale = vi.fn();
      const field = <input aria-label="Guest message" />;
      const view = render(tree({ onStale, children: field }));
      await copyToFriday();
      await focusReload();
      fireEvent.click(screen.getByRole("button", { name: "Reload hours" }));
      screen.getByLabelText("Guest message").focus();
      (document.activeElement as HTMLElement).blur();
      view.rerender(tree({ onStale, version: 5, children: field }));
      expect(document.body).toHaveFocus();
    });
  });

  describe("focus on a control that goes away (#7979)", () => {
    it("lands on Edit when the hold ends while focus is on Reload hours, with no click", async () => {
      const onStale = vi.fn();
      const view = render(tree({ onStale }));
      await copyToFriday();
      await focusReload();
      view.rerender(tree({ onStale, version: 5 }));
      expect(edit()).toHaveFocus();
    });

    it("lands on Edit when Retry succeeds and the banner goes", async () => {
      const onStale = vi.fn();
      const view = render(tree({ onStale }));
      await copyToFriday();
      view.rerender(tree({ onStale, reloadError: "Network down" }));
      within(screen.getByRole("alert")).getByRole("button", { name: "Retry" }).focus();
      view.rerender(tree({ onStale, version: 5 }));
      expect(edit()).toHaveFocus();
    });

    it("lands on Reload hours when Retry answers but the read is still behind", async () => {
      const onStale = vi.fn();
      const view = render(tree({ onStale }));
      await copyToFriday();
      await findReload();
      view.rerender(tree({ onStale, reloadError: "Network down" }));
      within(screen.getByRole("alert")).getByRole("button", { name: "Retry" }).focus();
      view.rerender(tree({ onStale }));
      expect(screen.getByRole("button", { name: "Reload hours" })).toHaveFocus();
    });
  });

  it("leaves focus alone when the hold ends with no click on Reload hours", async () => {
    const view = render(tree());
    await copyToFriday();
    const copy = screen.getByRole("button", { name: "Copy hours…" });
    copy.focus();
    view.rerender(tree({ version: 5 }));
    expect(copy).toHaveFocus();
  });

  it("moves focus to Retry when a click on Reload hours fails", async () => {
    const onStale = vi.fn();
    const view = render(tree({ onStale }));
    await copyToFriday();
    await focusReload();
    fireEvent.click(screen.getByRole("button", { name: "Reload hours" }));
    view.rerender(tree({ onStale, reloadError: "Network down" }));
    expect(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" })).toHaveFocus();
  });

  it("offers one way to reload, not two, beside a failed reload", async () => {
    const view = render(tree());
    await copyToFriday();
    await findReload();
    view.rerender(tree({ reloadError: "Network down" }));
    expect(screen.queryByRole("button", { name: "Reload hours" })).not.toBeInTheDocument();
  });

  it("does not offer a reload once the version is here", async () => {
    const view = render(tree());
    await copyToFriday();
    view.rerender(tree({ version: 5 }));
    await vi.waitFor(() => expect(screen.queryByText(WAIT)).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Reload hours" })).not.toBeInTheDocument();
  });

  it("outlives the drawer: closed and opened again, Edit is still held", async () => {
    const view = render(tree());
    await copyToFriday();
    view.unmount();
    render(tree());
    expect(edit()).toHaveAttribute("aria-disabled", "true");
    expect(edit()).toHaveAccessibleDescription(WAIT);
  });

  it("ends for the opened-again drawer when the version arrives", async () => {
    const view = render(tree());
    await copyToFriday();
    view.unmount();
    const again = render(tree());
    again.rerender(tree({ version: 5 }));
    expect(edit()).not.toHaveAttribute("aria-disabled");
  });

  it("is kept per venue", async () => {
    const view = render(tree());
    await copyToFriday();
    view.unmount();
    venueId = nextVenue();
    render(tree());
    expect(edit()).not.toHaveAttribute("aria-disabled");
  });

  it("ignores a save refused by the server, which moved nothing", async () => {
    api.availability.saveConfig.mockRejectedValue(new Error("Network down"));
    function Save() {
      const { mutateAsync } = useSaveAvailabilityConfig();
      const body = { expectedVersion: 4, changes: {} } as never;
      return <Saves run={() => mutateAsync({ venueId, body })} />;
    }
    render(tree({ children: <Save /> }));
    await act(async () => {
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(edit()).not.toHaveAttribute("aria-disabled"));
  });

  describe.each([
    {
      name: "Undo",
      Surface: function Surface(props: { readonly venueId: string }) {
        const { mutateAsync } = useRevertAvailabilityChange();
        const run = () =>
          mutateAsync({ venueId: props.venueId, changeId: "chg-4", expectedVersion: 4 });
        return <Saves run={run} />;
      },
    },
    {
      name: "a closure",
      Surface: function Surface(props: { readonly venueId: string }) {
        const { mutateAsync } = useCreateClosure();
        const run = () =>
          mutateAsync({ venueId: props.venueId, body: {} as never, idempotencyKey: "k" });
        return <Saves run={run} />;
      },
    },
    {
      name: "a batch of closures",
      Surface: function Surface(props: { readonly venueId: string }) {
        const { mutateAsync } = useCreateClosures();
        const run = () =>
          mutateAsync({ venueId: props.venueId, body: {} as never, idempotencyKey: "k" });
        return <Saves run={run} />;
      },
    },
    {
      name: "a reopened closure",
      Surface: function Surface(props: { readonly venueId: string }) {
        const { mutateAsync } = useReopenClosure();
        const run = () =>
          mutateAsync({ venueId: props.venueId, ruleId: "r", tellCancelledGuests: false });
        return <Saves run={run} />;
      },
    },
    {
      name: "a Tonight change",
      Surface: function Surface(props: { readonly venueId: string }) {
        const { mutateAsync } = useSetTonight();
        return <Saves run={() => mutateAsync({ venueId: props.venueId, body: {} as never })} />;
      },
    },
    {
      name: "an ended Tonight change",
      Surface: function Surface(props: { readonly venueId: string }) {
        const { mutateAsync } = useEndTonight();
        return <Saves run={() => mutateAsync({ venueId: props.venueId, ruleId: "r" })} />;
      },
    },
  ])("from $name, a save made outside the drawer", ({ Surface }) => {
    it("holds Edit until the reload brings its version", async () => {
      const view = render(tree({ children: <Surface venueId={venueId} /> }));
      await vi.waitFor(() => expect(edit()).toHaveAttribute("aria-disabled", "true"));
      await act(async () => {
        await Promise.resolve();
      });
      expect(edit()).toHaveAttribute("aria-disabled", "true");
      view.rerender(tree({ version: 5, children: <Surface venueId={venueId} /> }));
      expect(edit()).not.toHaveAttribute("aria-disabled");
    });
  });

  describe("the Copy dialog's close animation, under normal motion", () => {
    beforeEach(() => {
      window.matchMedia = matchMediaStub(false);
    });
    afterEach(() => {
      window.matchMedia = matchMediaStub(true);
    });

    it("still closes the Copy dialog and returns focus to Edit, with real motion playing", async () => {
      render(tree());
      const dialog = await openCopyToOtherDays();
      fireEvent.click(within(dialog).getByRole("checkbox", { name: "Saturday" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Copy to Sat" }));
      await waitFor(
        () => {
          expect(
            screen.queryByRole("dialog", { name: /Copy .* to other days/ })
          ).not.toBeInTheDocument();
          expect(edit()).toHaveFocus();
        },
        { timeout: 3000 }
      );
    });
  });
});
