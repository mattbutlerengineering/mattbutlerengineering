import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { AvailabilityConfigV2State } from "@mbe/types";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});

import { fakeApi, renderWithApi, resetFakeApi } from "./closure-api-test-helpers.js";
import { ClearChangesDialog } from "./ClearChangesDialog.js";
import { fixtureConfigV2 } from "./test-fixture-v2.js";

const state: AvailabilityConfigV2State = {
  config: fixtureConfigV2({
    dateExceptions: [
      {
        id: "ex-1",
        kind: "use_schedule",
        startsOn: "2026-12-25",
        endsOn: "2026-12-25",
        scheduleId: "sched-1",
        source: "manual",
      },
    ],
  }),
  version: 5,
  source: "rows",
};

describe("ClearChangesDialog", () => {
  beforeEach(() => {
    resetFakeApi();
  });

  it("stays open while it saves, and says so when the save fails (#14968)", async () => {
    const rejectors: Array<(reason?: unknown) => void> = [];
    fakeApi.availability.saveConfigV2.mockImplementation(
      () => new Promise((_resolve, reject) => void rejectors.push(reject))
    );
    const onClose = vi.fn();
    renderWithApi(
      <ClearChangesDialog
        open
        venueId="venue-1"
        state={state}
        dates={["2026-12-25"]}
        onClose={onClose}
        onFinished={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear changes" }));
    const cancel = screen.getByRole("button", { name: "Keep changes" });
    await waitFor(() => expect(cancel).toHaveAttribute("aria-disabled", "true"));
    fireEvent.click(cancel);
    fireEvent.keyDown(cancel, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => rejectors[0]!(new TypeError("Failed to fetch")));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("ignores synchronous double-click while clearing date changes", async () => {
    const resolvers: Array<(value: unknown) => void> = [];
    fakeApi.availability.saveConfigV2.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        })
    );
    const onFinished = vi.fn();

    renderWithApi(
      <ClearChangesDialog
        open
        venueId="venue-1"
        state={state}
        dates={["2026-12-25"]}
        onClose={vi.fn()}
        onFinished={onFinished}
      />
    );

    const btn = screen.getByRole("button", { name: "Clear changes" });
    act(() => {
      btn.click();
      btn.click();
    });

    await waitFor(() =>
      expect(fakeApi.availability.saveConfigV2.mock.calls.length).toBeGreaterThanOrEqual(1)
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(fakeApi.availability.saveConfigV2).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!({ version: 6, changeId: "chg-6" });
    });
    expect(onFinished).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Clear changes" }));
    await waitFor(() => expect(fakeApi.availability.saveConfigV2).toHaveBeenCalledTimes(2));
  });
});
