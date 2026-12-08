import { beforeAll, beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { ApiClientError } from "@mbe/api-client";
import type {
  AvailabilityConfigState,
  ClosureImpact,
  DateRule,
  FloorPlanSection,
  Table,
} from "@mbe/types";

const setTonight = vi.hoisted(() => vi.fn());
const endTonight = vi.hoisted(() => vi.fn());
const viewport = vi.hoisted(() => ({ value: "desktop" as "desktop" | "phone" }));

vi.mock("../../hooks/useTonight.js", () => ({
  useSetTonight: () => ({ mutateAsync: setTonight, isPending: false }),
  useEndTonight: () => ({ mutateAsync: endTonight, isPending: false }),
}));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/useRefreshAvailability.js", () => ({ useRefreshAvailability: () => refresh }));
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));
vi.mock("../../hooks/useViewport.js", () => ({ useViewport: () => viewport.value }));
vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("./CloseDialog.js", () => ({
  CloseDialog: (props: { hostLocked?: boolean; onClose: () => void }) => (
    <div role="dialog" aria-label="Close dialog" data-host-locked={String(!!props.hostLocked)}>
      <button type="button" onClick={props.onClose}>
        Dismiss close
      </button>
    </div>
  ),
}));

import { TonightControl, type TonightControlProps } from "./TonightControl.js";
import { fixtureConfig } from "./resolved-day-fixtures.js";
import { apiWrapper, fakeApi, resetFakeApi, flushPending } from "./closure-api-test-helpers.js";

const AXE_OPTIONS = { rules: { "color-contrast": { enabled: false } } };
const TODAY = "2026-10-30"; // a Friday, the fixture's regular service day
const NOW = new Date("2026-10-30T20:00:00Z");

// Free-text `location` deliberately disagrees with the section: Tonight groups by section only.
const TABLES = [
  { id: "t1", name: "P1", location: "Terrace", sectionId: "s-patio", isActive: true },
  { id: "t2", name: "P2", location: "Terrace", sectionId: "s-patio", isActive: true },
  { id: "t3", name: "B1", location: "Front", sectionId: "s-bar", isActive: true },
  { id: "t4", name: "X1", location: "Garden", sectionId: null, isActive: true },
] as unknown as Table[];

const SECTIONS = [
  { id: "s-bar", name: "Bar" },
  { id: "s-patio", name: "Patio" },
] as unknown as FloorPlanSection[];

const PAUSE_RULE = {
  id: "r-pause",
  kind: "tonight",
  targetKind: "booking",
  bookingTypes: ["online"],
  startsOn: TODAY,
  endsOn: TODAY,
  expiresAt: "2026-10-31T11:00:00.000Z",
  payload: { version: 1, stop: { from: 0, to: 2880 } },
} as DateRule;

const IMPACT: ClosureImpact = {
  reservations: 2,
  covers: 6,
  depositsHeld: 0,
  groups: [
    {
      groupKey: `${TODAY}:shortened`,
      date: TODAY,
      kind: "shortened",
      covers: 6,
      depositsHeld: 0,
      reservations: [1, 2].map((n) => ({
        id: `r${n}`,
        startTime: `${TODAY}T05:30:00Z`,
        endTime: `${TODAY}T06:30:00Z`,
        partySize: 3,
        guestName: `Guest ${n}`,
        deposit: null,
        runsIntoClosure: false,
      })),
    },
  ],
};

function decisionRequired() {
  return new ApiClientError(
    {
      type: "about:blank",
      title: "decision-required",
      status: 422,
      detail: "Every affected group needs a choice",
      code: "decision-required",
      groupKeys: [`${TODAY}:shortened`],
    } as never,
    "POST",
    "tonight"
  );
}

function moveUnavailable() {
  return new ApiClientError(
    {
      type: "about:blank",
      title: "Unprocessable Entity",
      status: 422,
      detail: "Some bookings have no open time to move to",
      code: "move-unavailable",
      reservationIds: ["r2"],
    } as never,
    "POST",
    "tonight"
  );
}

function conflict(code: "version-conflict" | "closure-exists", winningChange?: unknown) {
  return new ApiClientError(
    {
      type: "about:blank",
      title: "Conflict",
      status: 409,
      detail: "conflict",
      code,
      ...(winningChange ? { winningChange } : {}),
    } as never,
    "POST",
    "tonight"
  );
}

/** A venue that closes at 2:00 AM (minute 1560 of its service day). */
function lateState(): AvailabilityConfigState {
  const base = stateWith();
  return {
    ...base,
    config: {
      ...base.config,
      scheduleServices: base.config.scheduleServices.map((s) => ({ ...s, closesAt: 1560 })),
    },
  };
}

function stateWith(...rules: DateRule[]): AvailabilityConfigState {
  return { config: fixtureConfig(...rules), version: 7, source: "rows" };
}

function controlElement(props: Partial<TonightControlProps> = {}) {
  return (
    <MemoryRouter>
      <ToastProvider>
        <main>
          <TonightControl
            venueId="venue-1"
            state={stateWith()}
            timezone="America/Los_Angeles"
            now={NOW}
            viewerRole="manager"
            hostEmergencyClose={false}
            tables={TABLES}
            sections={SECTIONS}
            {...props}
          />
        </main>
      </ToastProvider>
    </MemoryRouter>
  );
}

function renderControl(props: Partial<TonightControlProps> = {}) {
  return render(controlElement(props), { wrapper: apiWrapper() });
}

function open() {
  fireEvent.click(screen.getByRole("button", { name: /^Tonight/ }));
}

describe("TonightControl", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    resetFakeApi();
    // No answer yet, until a case gives one.
    fakeApi.availability.getClosureImpact.mockReturnValue(new Promise(() => {}));
    fakeApi.availability.closureCallList.mockResolvedValue([
      {
        outcomeId: "o1",
        guestName: "Guest 1",
        partySize: 3,
        startTime: "2026-10-31T05:30:00Z",
        guestPhone: "555-0100",
      },
    ]);
    viewport.value = "desktop";
    setTonight.mockResolvedValue({
      outcomes: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
    });
    endTonight.mockResolvedValue({ version: 8, changeId: "c" });
  });

  describe("defaultOpen (the Today line's deep link)", () => {
    it("starts with the panel open", () => {
      renderControl({ viewerRole: "manager", defaultOpen: true });
      expect(screen.getByRole("switch", { name: "Pause online booking" })).toBeInTheDocument();
    });

    it("starts closed by default", () => {
      renderControl({ viewerRole: "manager" });
      expect(screen.queryByRole("switch", { name: "Pause online booking" })).toBeNull();
    });
  });

  describe("Host without the grant", () => {
    it("hides the emergency close and explains who can use it as text", () => {
      renderControl({ viewerRole: "host", hostEmergencyClose: false });
      open();
      expect(screen.queryByRole("button", { name: /Emergency: close tonight/ })).toBeNull();
      expect(screen.getByText(/Only managers can close in an emergency/)).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Who can close in an emergency?" })).toBeNull();
    });

    it("can still pause online booking", async () => {
      renderControl({ viewerRole: "host" });
      open();
      fireEvent.click(screen.getByRole("switch", { name: "Pause online booking" }));
      await waitFor(() => expect(setTonight).toHaveBeenCalledOnce());
      expect(setTonight.mock.calls[0]![0]).toMatchObject({
        venueId: "venue-1",
        body: { expectedVersion: 7, change: { type: "pause_online" } },
      });
    });
  });

  describe("Host with the grant", () => {
    it("opens the Close dialog with What and When locked", () => {
      renderControl({ viewerRole: "host", hostEmergencyClose: true });
      open();
      fireEvent.click(screen.getByRole("button", { name: "Emergency: close tonight…" }));
      expect(screen.getByRole("dialog", { name: "Close dialog" })).toHaveAttribute(
        "data-host-locked",
        "true"
      );
    });

    it("shows the answer as text, not a link", () => {
      renderControl({ viewerRole: "host", hostEmergencyClose: true });
      open();
      expect(screen.getByText(/Hosts can close the whole venue for tonight/)).toBeInTheDocument();
      expect(screen.queryByRole("link")).toBeNull();
    });
  });

  describe("Ending a change from its chip", () => {
    it("shows an error beside the chips when ending fails with the panel closed", async () => {
      endTonight.mockRejectedValueOnce(new Error("boom"));
      renderControl({ state: stateWith(PAUSE_RULE) });
      const chips = screen.getByRole("list", { name: /./ });
      fireEvent.click(within(chips).getByRole("button", { name: /^Remove/ }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't apply that change");
    });
  });

  describe("Manager", () => {
    it("opens the Close dialog unlocked and links the footer to Settings", () => {
      renderControl({ viewerRole: "manager" });
      open();
      expect(screen.getByRole("link", { name: "Who can close in an emergency?" })).toHaveAttribute(
        "href",
        "/settings"
      );
      fireEvent.click(screen.getByRole("button", { name: "Emergency: close tonight…" }));
      expect(screen.getByRole("dialog", { name: "Close dialog" })).toHaveAttribute(
        "data-host-locked",
        "false"
      );
    });

    it("blocks every table in a section", async () => {
      renderControl();
      open();
      fireEvent.click(screen.getByRole("combobox", { name: "Block tables" }));
      fireEvent.click(screen.getByRole("option", { name: "Section: Patio" }));
      fireEvent.click(screen.getByRole("button", { name: "Block" }));
      await waitFor(() => expect(setTonight).toHaveBeenCalledOnce());
      expect(setTonight.mock.calls[0]![0].body.change).toEqual({
        type: "block_tables",
        tableIds: ["t1", "t2"],
        from: 780,
      });
    });

    it("offers sections by name and no free-text location option", () => {
      renderControl();
      open();
      fireEvent.click(screen.getByRole("combobox", { name: "Block tables" }));
      const names = screen.getAllByRole("option").map((o) => o.textContent);
      expect(names).toEqual(
        expect.arrayContaining(["All tables", "Section: Bar", "Section: Patio", "Choose tables…"])
      );
      expect(names.some((n) => /Terrace|Front|Garden|All tables in/.test(n ?? ""))).toBe(false);
    });

    it("groups the picker by section with a No section group and no location text", () => {
      renderControl();
      open();
      fireEvent.click(screen.getByRole("combobox", { name: "Block tables" }));
      fireEvent.click(screen.getByRole("option", { name: "Choose tables…" }));
      const patio = screen.getByRole("group", { name: "Patio" });
      expect(
        within(patio)
          .getAllByRole("checkbox")
          .map((c) => c.getAttribute("aria-label") ?? c.closest("label")?.textContent)
      ).toEqual(["P1", "P2"]);
      expect(
        within(screen.getByRole("group", { name: "Bar" })).getByRole("checkbox", { name: "B1" })
      ).toBeInTheDocument();
      expect(
        within(screen.getByRole("group", { name: "No section" })).getByRole("checkbox", {
          name: "X1",
        })
      ).toBeInTheDocument();
      expect(screen.queryByText(/Terrace|Front|Garden/)).toBeNull();
    });

    it("blocks a table picked from the No section group", async () => {
      renderControl();
      open();
      fireEvent.click(screen.getByRole("combobox", { name: "Block tables" }));
      fireEvent.click(screen.getByRole("option", { name: "Choose tables…" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "X1" }));
      fireEvent.click(screen.getByRole("button", { name: "Block" }));
      await waitFor(() => expect(setTonight).toHaveBeenCalledOnce());
      expect(setTonight.mock.calls[0]![0].body.change).toMatchObject({ tableIds: ["t4"] });
    });

    it("shows only No section when the venue has no sections", () => {
      renderControl({ sections: [] });
      open();
      fireEvent.click(screen.getByRole("combobox", { name: "Block tables" }));
      expect(screen.queryByRole("option", { name: /^Section:/ })).toBeNull();
      fireEvent.click(screen.getByRole("option", { name: "Choose tables…" }));
      expect(screen.getByRole("group", { name: "No section" })).toBeInTheDocument();
    });

    it("blocks the individual tables picked", async () => {
      renderControl();
      open();
      fireEvent.click(screen.getByRole("combobox", { name: "Block tables" }));
      fireEvent.click(screen.getByRole("option", { name: "Choose tables…" }));
      expect(screen.getByRole("button", { name: "Block" })).toBeDisabled();
      fireEvent.click(screen.getByRole("checkbox", { name: /P2/ }));
      fireEvent.click(screen.getByRole("checkbox", { name: /B1/ }));
      fireEvent.click(screen.getByRole("button", { name: "Block" }));
      await waitFor(() => expect(setTonight).toHaveBeenCalledOnce());
      expect(setTonight.mock.calls[0]![0].body.change).toEqual({
        type: "block_tables",
        tableIds: ["t2", "t3"],
        from: 780,
      });
    });

    it("blocks for a window that crosses midnight", async () => {
      renderControl({ state: lateState() });
      open();
      const from = screen.getByRole("combobox", { name: "Block from" });
      const until = screen.getByRole("combobox", { name: "Block until" });
      const block = screen.getByRole("button", { name: "Block" });
      // From, Until, then Block: the button comes after what it acts on (#7980).
      expect(from.compareDocumentPosition(until) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING
      );
      expect(until.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING
      );
      fireEvent.click(screen.getByRole("combobox", { name: "Block from" }));
      fireEvent.click(screen.getByRole("option", { name: "11:30 PM" }));
      fireEvent.click(screen.getByRole("combobox", { name: "Block until" }));
      fireEvent.click(screen.getAllByRole("option", { name: "1:00 AM (next day)" }).at(-1)!);
      fireEvent.click(screen.getByRole("button", { name: "Block" }));
      await waitFor(() => expect(setTonight).toHaveBeenCalledOnce());
      expect(setTonight.mock.calls[0]![0].body.change).toEqual({
        type: "block_tables",
        tableIds: ["t1", "t2", "t3", "t4"],
        from: 1410,
        to: 1500,
      });
    });

    it("refuses an until that is not after the effective from", () => {
      renderControl({ state: lateState() });
      open();
      fireEvent.click(screen.getByRole("combobox", { name: "Block until" }));
      fireEvent.click(screen.getByRole("option", { name: "11:30 AM" }));
      expect(screen.getByRole("button", { name: "Block" })).toBeDisabled();
    });

    it("says from when only the start was set", () => {
      renderControl({
        state: stateWith({
          ...PAUSE_RULE,
          id: "r-from",
          targetKind: "tables",
          tableIds: ["t1"],
          payload: { version: 1, stop: { from: 1170, to: 2880 } },
        } as DateRule),
      });
      expect(screen.getByText("1 table blocked · from 7:30 PM")).toBeInTheDocument();
    });

    it("shows the window on the chip", () => {
      renderControl({
        state: stateWith({
          ...PAUSE_RULE,
          id: "r-block",
          targetKind: "tables",
          tableIds: ["t1"],
          payload: { version: 1, stop: { from: 1410, to: 1500 } },
        } as DateRule),
      });
      expect(screen.getByText("1 table blocked · 11:30 PM–1:00 AM (next day)")).toBeInTheDocument();
    });

    it("shows the failure inline and keeps the control usable", async () => {
      setTonight.mockRejectedValueOnce(new Error("boom"));
      renderControl();
      open();
      fireEvent.click(screen.getByRole("switch", { name: "Pause online booking" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't apply that change");
    });

    it("says who can do it when the server refuses with 403, not to try again", async () => {
      setTonight.mockRejectedValueOnce(
        new ApiClientError(
          { type: "about:blank", title: "Forbidden", status: 403, detail: "forbidden" } as never,
          "POST",
          "tonight"
        )
      );
      renderControl({ viewerRole: "host" });
      open();
      fireEvent.click(screen.getByRole("switch", { name: "Pause online booking" }));
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("That would close tonight. Only a manager");
      expect(alert).not.toHaveTextContent("Try again");
    });
  });

  describe("conflicts", () => {
    it("names the change that won on a version conflict and refreshes", async () => {
      setTonight.mockRejectedValueOnce(
        conflict("version-conflict", {
          id: "c1",
          actorId: "auth0|ana",
          at: "2026-10-30T20:15:00Z",
          kind: "tonight",
          summary: "Paused online booking",
        })
      );
      renderControl();
      open();
      fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(/changed first by a teammate/i);
      expect(alert).toHaveTextContent("Paused online booking");
      expect(refresh).toHaveBeenCalled();
    });

    it("refreshes instead of looping when the attempt already committed", async () => {
      setTonight.mockRejectedValueOnce(conflict("closure-exists"));
      renderControl();
      open();
      fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);
      expect(await screen.findByRole("alert")).toHaveTextContent(/already applied/i);
      expect(refresh).toHaveBeenCalled();
      // The next apply is a new attempt, not a replay of the committed id.
      fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);
      await waitFor(() => expect(setTonight).toHaveBeenCalledTimes(2));
      const [first, second] = setTonight.mock.calls.map((c) => c[0].body);
      expect(second.ruleId).not.toBe(first.ruleId);
    });

    it("keeps the attempt id for a retry of the same change, and mints a new one when it changes", async () => {
      setTonight.mockRejectedValue(new Error("lost"));
      renderControl({ state: lateState() });
      open();
      const apply = () => fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);
      apply();
      await waitFor(() => expect(setTonight).toHaveBeenCalledTimes(1));
      await screen.findByRole("alert");
      apply();
      await waitFor(() => expect(setTonight).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect(screen.getAllByRole("button", { name: "Apply" })[0]).toBeEnabled()
      );
      fireEvent.click(screen.getByRole("combobox", { name: "Close early at" }));
      fireEvent.click(screen.getByRole("option", { name: "1:00 AM (next day)" }));
      apply();
      await waitFor(() => expect(setTonight).toHaveBeenCalledTimes(3));
      const [first, second, third] = setTonight.mock.calls.map((c) => c[0].body);
      expect(second.ruleId).toBe(first.ruleId);
      expect(third.ruleId).not.toBe(first.ruleId);
    });
  });

  describe("close early", () => {
    it("applies directly when no booking is left after the new close", async () => {
      renderControl();
      open();
      fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);
      await waitFor(() => expect(setTonight).toHaveBeenCalledOnce());
      expect(setTonight.mock.calls[0]![0].body).toMatchObject({
        change: { type: "close_early", closeAt: 1320 },
      });
      await flushPending();
      expect(setTonight.mock.calls[0]![0].body.decisions).toBeUndefined();
      expect(screen.queryByText("Step 2 of 2")).toBeNull();
    });

    it.each([
      ["a Manager", { viewerRole: "manager", hostEmergencyClose: false }],
      ["a Host without the grant", { viewerRole: "host", hostEmergencyClose: false }],
      ["a Host with the grant", { viewerRole: "host", hostEmergencyClose: true }],
    ] as const)(
      "asks what to do with the bookings after the close, then resends with decisions (%s)",
      async (_who, role) => {
        fakeApi.availability.getClosureImpact.mockResolvedValue(IMPACT);
        setTonight.mockRejectedValueOnce(decisionRequired());
        renderControl(role);
        open();
        fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);

        const step2 = await screen.findByRole("dialog", { name: "Bookings after the new close" });
        expect(await within(step2).findByText(/Guest 1/)).toBeInTheDocument();
        fireEvent.click(within(step2).getByRole("radio", { name: /Cancel, notify & refund/ }));
        fireEvent.click(within(step2).getByRole("button", { name: "Close and cancel 2" }));

        await waitFor(() => expect(setTonight).toHaveBeenCalledTimes(2));
        const [first, second] = setTonight.mock.calls.map((c) => c[0].body);
        expect(second.change).toEqual({ type: "close_early", closeAt: 1320 });
        expect(second.decisions).toEqual([
          {
            groupKey: `${TODAY}:shortened`,
            action: "cancel",
            reservationIds: expect.any(Array),
          },
        ]);
        // The retry replays the first attempt's id.
        expect(second.ruleId).toBe(first.ruleId);
        await waitFor(() =>
          expect(screen.queryByRole("dialog", { name: "Bookings after the new close" })).toBeNull()
        );
      }
    );
  });

  describe("Tonight decisions: refusals and outcome (#7978)", () => {
    const STEP2 = { name: "Bookings after the new close" };

    async function toStep2() {
      fakeApi.availability.getClosureImpact.mockResolvedValue(IMPACT);
      setTonight.mockRejectedValueOnce(decisionRequired());
      renderControl();
      open();
      fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);
      const step2 = await screen.findByRole("dialog", STEP2);
      fireEvent.click(await within(step2).findByRole("radio", { name: /Cancel, notify & refund/ }));
      return step2;
    }

    it("drops the stale choice and reloads the bookings when a group changed", async () => {
      const step2 = await toStep2();
      fakeApi.availability.getClosureImpact.mockClear();
      setTonight.mockRejectedValueOnce(decisionRequired());
      fireEvent.click(within(step2).getByRole("button", { name: "Close and cancel 2" }));

      expect(
        await within(step2).findByText(/bookings changed while you were deciding/i)
      ).toBeTruthy();
      await waitFor(() => expect(fakeApi.availability.getClosureImpact).toHaveBeenCalled());
      expect(within(step2).getByRole("button", { name: "Choose for each group" })).toBeDisabled();
    });

    it("reloads the bookings after a refused move, so Move cannot be picked again blind (#7983)", async () => {
      const step2 = await toStep2();
      fakeApi.availability.getClosureImpact.mockClear();
      setTonight.mockRejectedValueOnce(moveUnavailable());
      fireEvent.click(within(step2).getByRole("button", { name: "Close and cancel 2" }));

      expect(await within(step2).findByText(/Nothing was saved, no guest was told/)).toBeTruthy();
      await flushPending();
      expect(fakeApi.availability.getClosureImpact).toHaveBeenCalledTimes(1);
      expect(within(step2).getByRole("button", { name: "Choose for each group" })).toBeDisabled();
    });

    it("refreshes the calendar and names the winning change on a version conflict", async () => {
      const step2 = await toStep2();
      setTonight.mockRejectedValueOnce(conflict("version-conflict"));
      fireEvent.click(within(step2).getByRole("button", { name: "Close and cancel 2" }));

      expect(
        await within(step2).findByText(/Availability changed since you opened this/)
      ).toBeTruthy();
      expect(refresh).toHaveBeenCalled();
    });

    describe("a save whose response was lost (#7978)", () => {
      const lost = () => new TypeError("Failed to fetch");
      const CANCEL = { name: "Close and cancel 2" };
      const KEEP = { name: "Close and keep 2" };
      const ruleIdOf = (call: number) => setTonight.mock.calls[call]![0].body.ruleId;

      async function lostThenKeep(step2: HTMLElement) {
        setTonight
          .mockRejectedValueOnce(lost())
          .mockRejectedValueOnce(conflict("version-conflict"));
        fireEvent.click(within(step2).getByRole("button", CANCEL));
        await within(step2).findByText(/may have gone through/);
        fireEvent.click(within(step2).getByRole("radio", { name: "Keep them and notify" }));
        fireEvent.click(within(step2).getByRole("button", KEEP));
      }

      it("retries an unchanged choice under the same rule id, which replays the truth", async () => {
        const step2 = await toStep2();
        setTonight.mockRejectedValueOnce(lost()).mockResolvedValueOnce({
          ruleId: "r",
          outcomes: { cancel: 2, move: 0, keep_notify: 0, keep_silent: 0 },
        });
        fireEvent.click(within(step2).getByRole("button", CANCEL));
        await within(step2).findByText(/may have gone through/);
        fireEvent.click(within(step2).getByRole("button", CANCEL));

        await waitFor(() => expect(setTonight).toHaveBeenCalledTimes(3));
        expect(ruleIdOf(2)).toBe(ruleIdOf(1));
      });

      it("sends a changed choice as a new attempt, never a replay of the old one", async () => {
        const step2 = await toStep2();
        await lostThenKeep(step2);

        await waitFor(() => expect(setTonight).toHaveBeenCalledTimes(3));
        expect(ruleIdOf(2)).not.toBe(ruleIdOf(1));
        expect(setTonight.mock.calls[2]![0].body.decisions[0].action).toBe("keep_notify");
      });

      it("shows what really applied once the reload finds the earlier try saved", async () => {
        fakeApi.availability.getClosureImpact.mockResolvedValue(IMPACT);
        setTonight.mockRejectedValueOnce(decisionRequired());
        const view = renderControl();
        open();
        fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);
        const step2 = await screen.findByRole("dialog", STEP2);
        fireEvent.click(
          await within(step2).findByRole("radio", { name: /Cancel, notify & refund/ })
        );
        await lostThenKeep(step2);
        await waitFor(() => expect(refresh).toHaveBeenCalled());

        const saved = {
          id: ruleIdOf(1),
          kind: "tonight",
          targetKind: "venue",
          startsOn: TODAY,
          endsOn: TODAY,
          payload: { version: 1, closeAt: 1320 },
        } as DateRule;
        view.rerender(controlElement({ state: { ...stateWith(saved), version: 8 } }));

        expect(await within(step2).findByText(/An earlier try was saved: cancel 2/)).toBeTruthy();
        expect(within(step2).queryByRole("radio")).toBeNull();
        expect(within(step2).queryByRole("button", KEEP)).toBeNull();
        fireEvent.click(within(step2).getByRole("button", { name: "Call list" }));
        expect(await screen.findByRole("dialog", { name: "Call list" })).toBeInTheDocument();
        expect(fakeApi.availability.closureCallList).toHaveBeenCalledWith("venue-1", ruleIdOf(1));
      });

      it("says nothing was closed after a refusal that decided nothing (#7978)", async () => {
        const step2 = await toStep2();
        setTonight.mockRejectedValueOnce(decisionRequired());
        fireEvent.click(within(step2).getByRole("button", CANCEL));
        await within(step2).findByText(/bookings changed while you were deciding/i);

        fireEvent.click(within(step2).getByRole("button", { name: "Cancel" }));

        const ask = screen.getByRole("alertdialog", { name: "Discard this closure?" });
        expect(within(ask).getByText(/Nothing has been closed/)).toBeTruthy();
      });

      it("does not promise nothing changed on a 502, which may have committed (#7978)", async () => {
        const step2 = await toStep2();
        setTonight.mockRejectedValueOnce(
          new ApiClientError(
            {
              type: "about:blank",
              title: "Bad Gateway",
              status: 502,
              detail: "Bad gateway",
              code: "bad-gateway",
            } as never,
            "POST",
            "tonight"
          )
        );
        fireEvent.click(within(step2).getByRole("button", CANCEL));

        expect(await within(step2).findByText(/may have gone through/)).toBeTruthy();
        expect(within(step2).queryByText(/nothing was changed/)).toBeNull();
      });

      it("gives closure-exists the settled maybe-saved text and reloads the calendar", async () => {
        const step2 = await toStep2();
        refresh.mockClear();
        setTonight.mockRejectedValueOnce(conflict("closure-exists"));
        fireEvent.click(within(step2).getByRole("button", CANCEL));

        expect(
          await within(step2).findByText(/may have gone through and cancelled guests/)
        ).toBeTruthy();
        expect(within(step2).queryByText(/already saved/)).toBeNull();
        expect(refresh).toHaveBeenCalled();
        expect(within(step2).getByRole("button", CANCEL)).toBeEnabled();
      });

      it("warns and reloads when the Manager leaves after it", async () => {
        const step2 = await toStep2();
        setTonight.mockRejectedValueOnce(lost());
        fireEvent.click(within(step2).getByRole("button", CANCEL));
        await within(step2).findByText(/may have gone through/);
        refresh.mockClear();

        fireEvent.click(within(step2).getByRole("button", { name: "Cancel" }));

        const ask = screen.getByRole("alertdialog", { name: "Leave this closure?" });
        expect(within(ask).getByText(/may have gone through/)).toBeTruthy();
        expect(refresh).not.toHaveBeenCalled();
        fireEvent.click(within(ask).getByRole("button", { name: "Leave" }));
        expect(screen.queryByRole("dialog", STEP2)).toBeNull();
        expect(refresh).toHaveBeenCalled();
      });

      it("leaves without asking or reloading when nothing was saved or chosen", async () => {
        fakeApi.availability.getClosureImpact.mockResolvedValue(IMPACT);
        setTonight.mockRejectedValueOnce(decisionRequired());
        renderControl();
        open();
        fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);
        const step2 = await screen.findByRole("dialog", STEP2);
        refresh.mockClear();

        fireEvent.click(within(step2).getByRole("button", { name: "Cancel" }));

        expect(screen.queryByRole("dialog", STEP2)).toBeNull();
        expect(refresh).not.toHaveBeenCalled();
      });
    });

    it("reports the outcome in a toast and offers the call list", async () => {
      const step2 = await toStep2();
      setTonight.mockResolvedValueOnce({
        ruleId: "rule-1",
        outcomes: { cancel: 2, move: 0, keep_notify: 0, keep_silent: 0 },
      });
      fireEvent.click(within(step2).getByRole("button", { name: "Close and cancel 2" }));

      expect(
        await screen.findByText(/Closing early at 10:00 PM · 2 reservations notified/)
      ).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Call list" }));
      expect(await screen.findByRole("dialog", { name: "Call list" })).toBeInTheDocument();
      expect(fakeApi.availability.closureCallList).toHaveBeenCalledWith(
        "venue-1",
        setTonight.mock.calls[0]![0].body.ruleId
      );
    });

    it("does not tell the Manager to change a field when the bookings could not be read", async () => {
      fakeApi.availability.getClosureImpact.mockRejectedValue(new Error("boom"));
      setTonight.mockRejectedValueOnce(decisionRequired());
      renderControl();
      open();
      fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);
      const step2 = await screen.findByRole("dialog", STEP2);
      const retry = await within(step2).findByRole("button", { name: "Try again" });
      expect(within(step2).queryByText(/Change a field/)).toBeNull();
      fakeApi.availability.getClosureImpact.mockClear();
      fireEvent.click(retry);
      await waitFor(() => expect(fakeApi.availability.getClosureImpact).toHaveBeenCalled());
    });
  });

  describe("desktop popover selects", () => {
    it("applies the time the Host clicked with the mouse, not the default", async () => {
      const user = userEvent.setup();
      renderControl();
      await user.click(screen.getByRole("button", { name: /^Tonight/ }));
      await user.click(screen.getByRole("combobox", { name: "Close early at" }));
      await user.click(screen.getByRole("option", { name: "9:30 PM" }));
      expect(screen.getByRole("combobox", { name: "Close early at" })).toHaveTextContent("9:30 PM");
      await user.click(screen.getAllByRole("button", { name: "Apply" })[0]!);
      await waitFor(() => expect(setTonight).toHaveBeenCalledOnce());
      expect(setTonight.mock.calls[0]![0].body.change).toEqual({
        type: "close_early",
        closeAt: 1290,
      });
    });

    it("keeps the panel open when Enter commits a select option", async () => {
      const user = userEvent.setup();
      renderControl();
      await user.click(screen.getByRole("button", { name: /^Tonight/ }));
      screen.getByRole("combobox", { name: "Close early at" }).focus();
      await user.keyboard("{ArrowUp}{ArrowUp}{Enter}");
      expect(screen.getByTestId("tonight-panel")).toBeInTheDocument();
      expect(screen.getByRole("combobox", { name: "Close early at" })).not.toHaveTextContent(
        "10:00 PM"
      );
    });
  });

  describe("times after midnight", () => {
    it("offers the service's late minutes, labelled as the next day", async () => {
      renderControl({ state: lateState() });
      open();
      fireEvent.click(screen.getByRole("combobox", { name: "Close early at" }));
      fireEvent.click(screen.getByRole("option", { name: "1:00 AM (next day)" }));
      fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);
      await waitFor(() => expect(setTonight).toHaveBeenCalledOnce());
      expect(setTonight.mock.calls[0]![0].body.change).toEqual({
        type: "close_early",
        closeAt: 1500,
      });
    });

    it("stops booking across midnight", async () => {
      renderControl({ state: lateState() });
      open();
      fireEvent.click(screen.getByRole("combobox", { name: "Stop booking from" }));
      fireEvent.click(screen.getByRole("option", { name: "11:30 PM" }));
      fireEvent.click(screen.getByRole("combobox", { name: "to" }));
      fireEvent.click(screen.getAllByRole("option", { name: "1:00 AM (next day)" }).at(-1)!);
      fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[1]!);
      await waitFor(() => expect(setTonight).toHaveBeenCalledOnce());
      expect(setTonight.mock.calls[0]![0].body.change).toEqual({
        type: "stop_window",
        from: 1410,
        to: 1500,
      });
    });
  });

  describe("past midnight on the service day", () => {
    // Every day: Dinner 17:00 to 02:00. 00:30 PDT Friday 2026-10-30 is still Thursday's service.
    const AFTER_MIDNIGHT = new Date("2026-10-30T07:30:00Z");
    const THURSDAY_PAUSE = {
      ...PAUSE_RULE,
      startsOn: "2026-10-29",
      endsOn: "2026-10-29",
      expiresAt: "2026-10-30T11:00:00.000Z",
    } as DateRule;

    function nightState(closesAt: number, ...rules: DateRule[]): AvailabilityConfigState {
      const base = stateWith(...rules);
      return {
        ...base,
        config: {
          ...base.config,
          scheduleServices: [{ ...base.config.scheduleServices[1]!, closesAt }],
          assignments: [
            { id: "as-all", scheduleId: "regular", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
          ],
        },
      };
    }

    it("shows the changes made for the service day", () => {
      renderControl({ state: nightState(1560, THURSDAY_PAUSE), now: AFTER_MIDNIGHT });
      expect(screen.getByText(/Online paused/)).toBeInTheDocument();
    });

    it("closes early on the service day's scale", async () => {
      renderControl({ state: nightState(1560), now: AFTER_MIDNIGHT });
      open();
      fireEvent.click(screen.getByRole("combobox", { name: "Close early at" }));
      expect(screen.queryByRole("option", { name: "1:00 AM" })).toBeNull();
      fireEvent.click(screen.getByRole("option", { name: "1:00 AM (next day)" }));
      fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);
      await waitFor(() => expect(setTonight).toHaveBeenCalledOnce());
      expect(setTonight.mock.calls[0]![0].body.change).toEqual({
        type: "close_early",
        closeAt: 1500,
      });
    });

    it("previews the close-early rule on the service day", async () => {
      fakeApi.availability.getClosureImpact.mockResolvedValue(IMPACT);
      setTonight.mockRejectedValueOnce(decisionRequired());
      renderControl({ state: nightState(1560), now: AFTER_MIDNIGHT });
      open();
      fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);
      expect(
        await screen.findByRole("dialog", { name: "Bookings after the new close" })
      ).toBeInTheDocument();
      await waitFor(() =>
        expect(fakeApi.availability.getClosureImpact).toHaveBeenLastCalledWith(
          "venue-1",
          expect.objectContaining({
            kind: "tonight",
            startsOn: "2026-10-29",
            endsOn: "2026-10-29",
          }),
          undefined
        )
      );
    });

    it("starts the close-early and stop pickers inside a 5 PM to 9 PM day", async () => {
      renderControl({ state: nightState(1260), now: NOW });
      open();
      expect(screen.getByRole("combobox", { name: "Close early at" })).toHaveTextContent("9:00 PM");
      fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]!);
      await waitFor(() => expect(setTonight).toHaveBeenCalledOnce());
      expect(setTonight.mock.calls[0]![0].body.change).toEqual({
        type: "close_early",
        closeAt: 1260,
      });
      fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[1]!);
      await waitFor(() => expect(setTonight).toHaveBeenCalledTimes(2));
      expect(setTonight.mock.calls[1]![0].body.change).toEqual({
        type: "stop_window",
        from: 1170,
        to: 1200,
      });
    });

    it("starts the pickers inside an 11 AM to 3 PM day with a valid stop window", async () => {
      const base = nightState(900);
      renderControl({
        state: {
          ...base,
          config: {
            ...base.config,
            scheduleServices: [
              { ...base.config.scheduleServices[0]!, opensAt: 660, closesAt: 900 },
            ],
          },
        },
        now: NOW,
      });
      open();
      expect(screen.getByRole("combobox", { name: "Close early at" })).toHaveTextContent("3:00 PM");
      fireEvent.click(screen.getAllByRole("button", { name: "Apply" })[1]!);
      await waitFor(() => expect(setTonight).toHaveBeenCalledOnce());
      expect(setTonight.mock.calls[0]![0].body.change).toEqual({
        type: "stop_window",
        from: 870,
        to: 900,
      });
    });

    it("sends the service-day minute for Now", async () => {
      renderControl({ state: nightState(1560), now: new Date("2026-10-30T08:30:00Z") });
      open();
      fireEvent.click(screen.getByRole("button", { name: "Block" }));
      await waitFor(() => expect(setTonight).toHaveBeenCalledOnce());
      expect(setTonight.mock.calls[0]![0].body.change).toMatchObject({ from: 1530 });
    });

    it("offers no time past a 10 PM close", () => {
      renderControl({ state: nightState(1320), now: NOW });
      open();
      fireEvent.click(screen.getByRole("combobox", { name: "Close early at" }));
      expect(screen.getByRole("option", { name: "10:00 PM" })).toBeInTheDocument();
      expect(screen.queryByRole("option", { name: "10:30 PM" })).toBeNull();
      expect(screen.queryByRole("option", { name: /next day/ })).toBeNull();
    });
  });

  describe("chips", () => {
    it("shows each active change and ends it with the chip's remove button", async () => {
      renderControl({ state: stateWith(PAUSE_RULE) });
      const chip = screen.getByText(/Online paused/);
      expect(chip).toBeInTheDocument();
      fireEvent.click(within(chip.closest("span")!).getByRole("button"));
      await waitFor(() =>
        expect(endTonight).toHaveBeenCalledWith({ venueId: "venue-1", ruleId: "r-pause" })
      );
    });

    it("shows the pause toggle on and ends it when switched off", async () => {
      renderControl({ state: stateWith(PAUSE_RULE) });
      open();
      const toggle = screen.getByRole("switch", { name: "Pause online booking" });
      expect(toggle).toBeChecked();
      fireEvent.click(toggle);
      await waitFor(() => expect(endTonight).toHaveBeenCalledOnce());
    });
  });

  describe("on a phone", () => {
    it("opens as a bottom sheet with touch-sized controls", () => {
      viewport.value = "phone";
      renderControl();
      open();
      const sheet = screen.getByRole("dialog", { name: "Tonight" });
      expect(within(sheet).getByTestId("tonight-panel")).toHaveAttribute("data-layout", "sheet");
    });
  });

  describe("the trigger and drawer on another date (#8955)", () => {
    it("says plain Tonight, with no note, when the selected date is tonight", () => {
      renderControl({ selectedDate: "2026-10-30" });
      fireEvent.click(screen.getByRole("button", { name: /^Tonight/ }));
      expect(screen.getByRole("button", { name: "Tonight" })).toBeInTheDocument();
      expect(screen.queryByText(/These changes apply to tonight/)).not.toBeInTheDocument();
    });

    it("keeps Tonight and adds tonight's date when another date is selected", () => {
      renderControl({ selectedDate: "2026-11-21" });
      expect(screen.getByRole("button", { name: "Tonight · Fri, Oct 30" })).toBeInTheDocument();
    });

    it("tells the user the changes apply to tonight, not the selected date", () => {
      renderControl({ selectedDate: "2026-11-21" });
      fireEvent.click(screen.getByRole("button", { name: /^Tonight/ }));
      expect(
        within(screen.getByRole("dialog", { name: "Tonight" })).getByText(
          "These changes apply to tonight, not Sat, Nov 21."
        )
      ).toBeInTheDocument();
    });
  });

  describe("on desktop", () => {
    it("opens as a slide-out dialog, not a popover, and closes on Escape", async () => {
      renderControl({ selectedDate: "2026-11-21" });
      fireEvent.click(screen.getByRole("button", { name: /^Tonight/ }));
      const dialog = screen.getByRole("dialog", { name: "Tonight" });
      expect(within(dialog).getByTestId("tonight-panel")).toHaveAttribute("data-layout", "drawer");
      fireEvent.keyDown(dialog, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Tonight" })).toBeNull());
    });
  });

  it("has no axe violations when open", async () => {
    const { container } = renderControl();
    open();
    expect((await axe(container, AXE_OPTIONS)).violations).toEqual([]);
  });
});
