import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { AvailabilityBlock, DateException } from "@mbe/types";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});

import { fakeApi, flushPending, renderWithApi, resetFakeApi } from "./closure-api-test-helpers.js";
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

  it("cannot be closed while it reopens", async () => {
    fakeApi.availability.reopenClosureV2.mockImplementation(() => new Promise(() => undefined));
    const onClose = vi.fn();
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
        onClose={onClose}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    const keep = screen.getByRole("button", { name: "Keep closed" });
    await waitFor(() => expect(keep).toHaveAttribute("aria-disabled", "true"));
    fireEvent.click(keep);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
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

  describe("what else stays closed (#14675)", () => {
    const patio: AvailabilityBlock = {
      ...rule,
      id: "patio",
      targetKind: "section",
      sectionId: "s-patio",
    };
    const tableBlock = (...tableIds: string[]): AvailabilityBlock => ({
      ...rule,
      id: "tables",
      targetKind: "table",
      tableIds,
    });
    const open = (
      target: AvailabilityBlock,
      other: AvailabilityBlock,
      exceptions: readonly DateException[] = []
    ) =>
      renderWithApi(
        <ReopenClosureDialog
          venueId="venue-1"
          ruleId={target.id}
          subject="Fri, Dec 25"
          cancelled={2}
          onRetryCount={vi.fn()}
          rules={[target, other]}
          exceptions={exceptions}
          rule={target}
          today="2026-12-20"
          services={[]}
          onClose={vi.fn()}
        />
      );
    const staysClosed = /another still closes these dates/;

    beforeEach(() => {
      fakeApi.tables.list.mockResolvedValue({
        data: [
          { id: "p1", name: "P1", sectionId: "s-patio" },
          { id: "p2", name: "P2", sectionId: "s-patio" },
          { id: "bar", name: "Bar", sectionId: null },
        ],
      });
    });

    it("says a table of a closed section stays closed, and offers to tell no one", async () => {
      open(tableBlock("p1"), patio);
      expect(await screen.findByText(staysClosed)).toBeInTheDocument();
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    });

    it("offers to tell guests when only a table elsewhere is still blocked", async () => {
      open(patio, tableBlock("bar"));
      await waitFor(() => expect(fakeApi.tables.list).toHaveBeenCalled());
      await flushPending();
      expect(screen.getByRole("checkbox")).toBeChecked();
      expect(screen.queryByText(staysClosed)).not.toBeInTheDocument();
    });

    it("counts a day the whole venue is closed", async () => {
      open(patio, tableBlock("bar"), [
        {
          id: "xmas",
          kind: "closed",
          source: "manual",
          startsOn: "2026-12-25",
          endsOn: "2026-12-25",
        },
      ]);
      expect(await screen.findByText(staysClosed)).toBeInTheDocument();
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    });
  });
});
