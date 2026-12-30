import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";
import type { AvailabilityConfigV2State } from "@mbe/types";

const mutateAsync = vi.hoisted(() => vi.fn());
const revertAsync = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/useRefreshAvailability.js", () => ({ useRefreshAvailability: () => refresh }));

vi.mock("../../hooks/useAvailabilityV2.js", () => ({
  useSaveAvailabilityConfigV2: () => ({ mutateAsync }),
}));
vi.mock("../../hooks/useAvailability.js", () => ({
  useRevertAvailabilityChange: () => ({ mutateAsync: revertAsync }),
}));
vi.mock("../../hooks/useTableCombinations.js", () => ({
  useTableCombinations: () => ({ data: [] }),
}));
vi.mock("../../hooks/useTables.js", () => ({
  useTables: () => ({ data: [], isLoading: false, error: null, refetch: vi.fn() }),
}));
import type * as Rialto from "@mattbutlerengineering/rialto";
vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<typeof Rialto>()),
  useToast: () => ({ toast, dismiss: vi.fn() }),
}));

import { AvailabilityQuickSetup } from "./AvailabilityQuickSetup.js";

const EMPTY: AvailabilityConfigV2State = {
  config: {
    venueServices: [],
    weeklySchedules: [],
    weeklyScheduleServices: [],
    dateExceptions: [],
    availabilityBlocks: [],
    availabilityBlockTables: [],
  },
  version: 4,
  source: "empty",
};

function setup() {
  render(
    <main>
      <AvailabilityQuickSetup venueId="venue-1" state={EMPTY} />
    </main>
  );
  fireEvent.click(screen.getByRole("button", { name: "Dinner" }));
  fireEvent.click(screen.getByRole("button", { name: "Weekdays" }));
  fireEvent.click(screen.getByRole("button", { name: "Save and open bookings" }));
}

function problem(status: number, code: string, detail: string) {
  return new ApiClientError(
    { type: "about:blank", title: code, status, detail, code } as never,
    "PUT",
    "/api/v1/venues/venue-1/availability/v2/config"
  );
}

describe("AvailabilityQuickSetup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("warns before the tab closes once hours are typed, and not before", () => {
    render(
      <main>
        <AvailabilityQuickSetup venueId="venue-1" state={EMPTY} />
      </main>
    );
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Weekdays" }));
    expect(leave()).toBe(true);
  });

  it("saves the regular week against the version it read and toasts the open days", async () => {
    mutateAsync.mockResolvedValue({ version: 5, changeId: "c1" });
    setup();
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    const call = mutateAsync.mock.calls[0]?.[0];
    expect(call).toMatchObject({ venueId: "venue-1", body: { expectedVersion: 4 } });
    expect(call.body.changes.upsert.weeklySchedules[0]).toMatchObject({ isDefault: true });
    expect(call.body.changes.upsert.weeklyScheduleServices[0]).toMatchObject({
      opensAt: 1020,
      lastSeatingAt: 1275,
      closesAt: 1320,
    });
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Bookings are open Mon–Fri",
        })
      )
    );
  });

  it("offers Undo on the toast, reverting that save against the version it produced", async () => {
    mutateAsync.mockResolvedValue({ version: 5, changeId: "c1" });
    revertAsync.mockResolvedValue({ version: 6, changeId: "c2" });
    setup();
    await waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
    const { action, duration } = toast.mock.calls[0]![0];
    expect(action.label).toBe("Undo");
    expect(duration).toBe(10_000);

    action.onClick();

    await waitFor(() =>
      expect(revertAsync).toHaveBeenCalledWith({
        venueId: "venue-1",
        changeId: "c1",
        expectedVersion: 5,
      })
    );
    await waitFor(() =>
      expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Change undone" }))
    );
  });

  it("explains a lost race and keeps the values", async () => {
    mutateAsync.mockRejectedValue(problem(409, "version-conflict", "Version conflict"));
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Someone else just changed availability/
    );
    expect(screen.getByLabelText("Service name")).toHaveValue("Dinner");
  });

  it("never overwrites a colleague's week unasked, then does when the manager saves again (#15123)", async () => {
    mutateAsync.mockRejectedValue(problem(409, "version-conflict", "Version conflict"));
    const onUnsavedChange = vi.fn();
    const card = (state: AvailabilityConfigV2State) => (
      <AvailabilityQuickSetup venueId="venue-1" state={state} onUnsavedChange={onUnsavedChange} />
    );
    const { rerender } = render(card(EMPTY));
    rerender(card({ ...EMPTY, version: 5, source: "rows" }));
    fireEvent.click(screen.getByRole("button", { name: "Dinner" }));
    fireEvent.click(screen.getByRole("button", { name: "Weekdays" }));
    fireEvent.click(screen.getByRole("button", { name: "Save and open bookings" }));
    await screen.findByRole("alert");
    expect(mutateAsync.mock.calls[0]![0].body.expectedVersion).toBe(4);
    expect(onUnsavedChange).toHaveBeenLastCalledWith(true);

    mutateAsync.mockResolvedValue({ version: 6, changeId: "c1" });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(onUnsavedChange).toHaveBeenLastCalledWith(false));
    expect(mutateAsync.mock.calls[1]![0].body.expectedVersion).toBe(5);
  });

  it("shows the house sentence for a server error and does not toast", async () => {
    mutateAsync.mockRejectedValue(problem(500, "server-error", "boom"));
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent(/reservations service hit a snag/);
    expect(toast).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("ignores rapid double-click on Save and open bookings while a save is in flight", async () => {
    let resolveSave!: (value: { version: number; changeId: string }) => void;
    mutateAsync.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        })
    );
    render(
      <main>
        <AvailabilityQuickSetup venueId="venue-1" state={EMPTY} />
      </main>
    );
    fireEvent.click(screen.getByRole("button", { name: "Dinner" }));
    fireEvent.click(screen.getByRole("button", { name: "Weekdays" }));

    const saveBtn = screen.getByRole("button", { name: "Save and open bookings" });
    act(() => {
      saveBtn.click();
      saveBtn.click();
    });

    await waitFor(() => expect(mutateAsync.mock.calls.length).toBeGreaterThanOrEqual(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(mutateAsync).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSave({ version: 5, changeId: "c1" });
    });
    await waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
  });

  it("toasts the union of the days any service runs", async () => {
    mutateAsync.mockResolvedValue({ version: 5, changeId: "c1" });
    render(
      <main>
        <AvailabilityQuickSetup venueId="venue-1" state={EMPTY} />
      </main>
    );
    fireEvent.click(screen.getByRole("button", { name: "Lunch" }));
    fireEvent.click(screen.getByRole("button", { name: "Different days for this service" }));
    fireEvent.click(screen.getByRole("button", { name: "Weekdays" }));
    fireEvent.click(screen.getByRole("button", { name: "Add another service" }));
    fireEvent.click(screen.getByRole("button", { name: "Brunch" }));
    fireEvent.click(screen.getByRole("button", { name: "Different days for this service" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Weekends" })[1]!);
    fireEvent.click(screen.getByRole("button", { name: "Save and open bookings" }));
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Bookings are open every day",
        })
      )
    );
  });
});
