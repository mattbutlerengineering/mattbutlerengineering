import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { AvailabilityBlock } from "@mbe/types";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});

import { fakeApi, renderWithApi, resetFakeApi } from "./closure-api-test-helpers.js";
import { ReopenClosureDialog } from "./ReopenClosureDialog.js";

const rule: AvailabilityBlock = {
  id: "closure-1",
  targetKind: "venue",
  startsOn: "2026-12-25",
  endsOn: "2026-12-25",
  repeatWeekdays: [],
  excludedDates: [],
  source: "manual",
};

describe("ReopenClosureDialog", () => {
  beforeEach(() => {
    resetFakeApi();
  });

  it("ignores synchronous double-click while reopening a closure and allows retry after failure", async () => {
    const rejectors: Array<(reason?: unknown) => void> = [];
    fakeApi.availability.reopenClosureV2.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectors.push(reject);
        })
    );

    renderWithApi(
      <ReopenClosureDialog
        venueId="venue-1"
        ruleId="closure-1"
        subject="Fri, Dec 25"
        cancelled={0}
        onRetryCount={vi.fn()}
        rules={[rule]}
        rule={rule}
        today="2026-12-20"
        services={[]}
        onClose={vi.fn()}
      />
    );

    const btn = screen.getByRole("button", { name: "Reopen" });
    act(() => {
      btn.click();
      btn.click();
    });

    await waitFor(() =>
      expect(fakeApi.availability.reopenClosureV2.mock.calls.length).toBeGreaterThanOrEqual(1)
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(fakeApi.availability.reopenClosureV2).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectors[0]!(new TypeError("Failed to fetch"));
    });
    expect(await screen.findByRole("alert")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    await waitFor(() => expect(fakeApi.availability.reopenClosureV2).toHaveBeenCalledTimes(2));
  });
});
