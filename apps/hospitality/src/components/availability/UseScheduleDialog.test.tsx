import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { AvailabilityConfigV2State } from "@mbe/types";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});

import { fakeApi, renderWithApi, resetFakeApi } from "./closure-api-test-helpers.js";
import { UseScheduleDialog } from "./UseScheduleDialog.js";
import { fixtureConfigV2 } from "./test-fixture-v2.js";

const state: AvailabilityConfigV2State = {
  config: fixtureConfigV2(),
  version: 5,
  source: "rows",
};

describe("UseScheduleDialog", () => {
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
      <UseScheduleDialog
        open
        venueId="venue-1"
        state={state}
        timezone="America/Los_Angeles"
        dates={["2026-12-25"]}
        onClose={onClose}
        onFinished={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Apply to 1 date" }));
    const cancel = screen.getByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveAttribute("aria-disabled", "true"));
    fireEvent.click(cancel);
    fireEvent.keyDown(cancel, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => rejectors[0]!(new TypeError("Failed to fetch")));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("ignores synchronous double-click while applying a schedule and allows retry after failure", async () => {
    const rejectors: Array<(reason?: unknown) => void> = [];
    fakeApi.availability.saveConfigV2.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectors.push(reject);
        })
    );

    renderWithApi(
      <UseScheduleDialog
        open
        venueId="venue-1"
        state={state}
        timezone="America/Los_Angeles"
        dates={["2026-12-25"]}
        onClose={vi.fn()}
        onFinished={vi.fn()}
      />
    );

    const btn = screen.getByRole("button", { name: "Apply to 1 date" });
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
      rejectors[0]!(new TypeError("Failed to fetch"));
    });
    expect(await screen.findByRole("alert")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Apply to 1 date" }));
    await waitFor(() => expect(fakeApi.availability.saveConfigV2).toHaveBeenCalledTimes(2));
  });

  it("names the one day it is for in words, not as 2026-12-25 (#14478)", () => {
    renderWithApi(
      <UseScheduleDialog
        open
        venueId="venue-1"
        state={state}
        timezone="America/Los_Angeles"
        dates={["2026-12-25"]}
        onClose={vi.fn()}
        onFinished={vi.fn()}
      />
    );

    expect(
      screen.getByRole("dialog", { name: "Use seasonal hours on Friday, December 25" })
    ).toBeInTheDocument();
  });
});
