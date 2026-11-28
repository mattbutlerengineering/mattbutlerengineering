import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";
import type { AvailabilityConfigState } from "@mbe/types";

const mutateAsync = vi.hoisted(() => vi.fn());
const revertAsync = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/useRefreshAvailability.js", () => ({ useRefreshAvailability: () => refresh }));

vi.mock("../../hooks/useAvailability.js", () => ({
  useSaveAvailabilityConfig: () => ({ mutateAsync }),
  useRevertAvailabilityChange: () => ({ mutateAsync: revertAsync }),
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

const EMPTY: AvailabilityConfigState = {
  config: {
    schedules: [],
    venueServices: [],
    scheduleServices: [],
    assignments: [],
    dateRules: [],
  },
  version: 4,
  source: "empty",
};

function setup() {
  const onStale = vi.fn();
  render(
    <main>
      <AvailabilityQuickSetup venueId="venue-1" state={EMPTY} onStale={onStale} />
    </main>
  );
  fireEvent.click(screen.getByRole("button", { name: "Dinner" }));
  fireEvent.click(screen.getByRole("button", { name: "Weekdays" }));
  fireEvent.click(screen.getByRole("button", { name: "Save and open bookings" }));
  return { onStale };
}

function problem(status: number, code: string, detail: string) {
  return new ApiClientError(
    { type: "about:blank", title: code, status, detail, code } as never,
    "PUT",
    "/api/v1/venues/venue-1/availability/config"
  );
}

describe("AvailabilityQuickSetup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("warns before the tab closes once hours are typed, and not before", () => {
    render(
      <main>
        <AvailabilityQuickSetup venueId="venue-1" state={EMPTY} onStale={vi.fn()} />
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
    expect(call.body.changes.upsert.schedules[0]).toMatchObject({ isRegular: true });
    expect(call.body.changes.upsert.scheduleServices[0]).toMatchObject({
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

  it("explains a lost race, refetches the version, and keeps the values", async () => {
    mutateAsync.mockRejectedValue(problem(409, "version-conflict", "Version conflict"));
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Someone else just changed availability/
    );
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Service name")).toHaveValue("Dinner");
  });

  it("shows the house sentence for a server error and does not toast", async () => {
    mutateAsync.mockRejectedValue(problem(500, "server-error", "boom"));
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent(/reservations service hit a snag/);
    expect(toast).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("toasts the union of the days any service runs", async () => {
    mutateAsync.mockResolvedValue({ version: 5, changeId: "c1" });
    render(
      <main>
        <AvailabilityQuickSetup venueId="venue-1" state={EMPTY} onStale={vi.fn()} />
      </main>
    );
    fireEvent.click(screen.getByRole("button", { name: "Lunch" }));
    fireEvent.click(screen.getByRole("button", { name: "Different days for this service" }));
    fireEvent.click(screen.getByRole("button", { name: "Weekdays" }));
    fireEvent.click(screen.getByRole("button", { name: "Add another service" }));
    // The first service is named, so only the new one still offers its chips.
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
