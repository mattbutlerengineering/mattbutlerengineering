import { beforeAll, describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigState } from "@mbe/types";

vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));
vi.mock("../../hooks/useAvailability.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useSaveAvailabilityConfig: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRevertAvailabilityChange: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("./AvailabilityGuestPreview.js", () => ({ AvailabilityGuestPreview: () => null }));
vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));

import { AvailabilityDayEditor } from "./AvailabilityDayEditor.js";
import {
  FIXTURE_DATE,
  FIXTURE_TIMEZONE,
  fixtureConfig,
  resolveFixtureDay,
} from "./resolved-day-fixtures.js";

const state: AvailabilityConfigState = { config: fixtureConfig(), version: 4, source: "rows" };

function editor(openRequest: number) {
  return (
    <ToastProvider>
      <main>
        <AvailabilityDayEditor
          venueId="venue-1"
          date={FIXTURE_DATE}
          day={resolveFixtureDay()}
          state={state}
          timezone={FIXTURE_TIMEZONE}
          today="2026-10-28"
          openRequest={openRequest}
          onDirtyChange={vi.fn()}
          onCancel={vi.fn()}
          onFinished={vi.fn()}
          onStale={vi.fn()}
        />
      </main>
    </ToastProvider>
  );
}

describe("AvailabilityDayEditor openRequest", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  it("stays in the read view until a request arrives, then opens the editor once", () => {
    const { rerender } = render(editor(0));
    expect(screen.queryByText("You’re changing")).not.toBeInTheDocument();
    rerender(editor(1));
    expect(screen.getByText("You’re changing")).toBeInTheDocument();
    expect(screen.getAllByText("You’re changing")).toHaveLength(1);
  });
});
