import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { AvailabilityConfigState } from "@mbe/types";
import type { AvailabilityScope } from "../../hooks/useAvailabilityScope.js";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import { fakeApi, renderWithApi, resetFakeApi } from "./closure-api-test-helpers.js";
import { CallListDialog } from "./CallListDialog.js";
import { ClosuresPanel } from "./ClosuresPanel.js";
import { SpecialDatesTab } from "./SpecialDatesTab.js";

/**
 * ADR-057, Request (read): a failed read is an ErrorRetryBanner with Retry bound to that query's
 * refetch, not a bare Alert. The first call fails, the second answers.
 */
const STATE = {
  version: 7,
  config: {
    schedules: [],
    venueServices: [],
    scheduleServices: [],
    assignments: [],
    dateRules: [],
  },
} as unknown as AvailabilityConfigState;

const SCOPE = {
  venueId: "venue-1",
  timezone: "America/Los_Angeles",
  today: "2026-12-01",
  isManager: true,
  refresh: vi.fn(),
  offerUndo: vi.fn(),
} as unknown as AvailabilityScope;

describe("closure read failures offer Retry (ADR-057)", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(resetFakeApi);

  it("ClosuresPanel: a failed closure summaries read retries the read", async () => {
    fakeApi.availability.listClosures.mockRejectedValueOnce(new Error("boom"));
    renderWithApi(<ClosuresPanel venueId="venue-1" state={STATE} scope={SCOPE} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load the closure counts");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(fakeApi.availability.listClosures).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("SpecialDatesTab: a failed closure summaries read retries the read", async () => {
    fakeApi.availability.listClosures.mockRejectedValueOnce(new Error("boom"));
    renderWithApi(
      <SpecialDatesTab
        venueId="venue-1"
        state={STATE}
        timezone="America/Los_Angeles"
        today="2026-12-01"
        onStale={vi.fn()}
        isManager
      />
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load the closure counts");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(fakeApi.availability.listClosures).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("CallListDialog: a failed call list read retries the read", async () => {
    fakeApi.availability.closureCallList.mockRejectedValueOnce(new Error("boom"));
    renderWithApi(<CallListDialog venueId="venue-1" ruleId="r-1" onClose={vi.fn()} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load the call list");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(fakeApi.availability.closureCallList).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
