import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { axe } from "vitest-axe";
import type { AvailabilityBlock, AvailabilityConfigV2State } from "@mbe/types";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import { CloseDialog } from "./CloseDialog.js";
import { chooseWhat, chooseWhen } from "./close-dialog-test-helpers.js";
import { fakeApi, flushPending, renderWithApi, resetFakeApi } from "./closure-api-test-helpers.js";
import { fixtureConfigV2 } from "./test-fixture-v2.js";

const AXE_OPTIONS = { rules: { "color-contrast": { enabled: false } } };
const CHRISTMAS = "2026-12-25";

const closure = (fields: Record<string, unknown> = {}): AvailabilityBlock =>
  ({
    id: "first",
    targetKind: "venue",
    startsOn: CHRISTMAS,
    endsOn: CHRISTMAS,
    repeatWeekdays: [],
    excludedDates: [],
    window: null,
    source: "manual",
    ...fields,
  }) as AvailabilityBlock;

function renderDialog(
  availabilityBlocks: readonly AvailabilityBlock[],
  extra: Partial<React.ComponentProps<typeof CloseDialog>> = {}
) {
  const state: AvailabilityConfigV2State = {
    config: fixtureConfigV2({ availabilityBlocks }),
    version: 7,
    source: "rows",
  };
  return renderWithApi(
    <CloseDialog
      venueId="venue-1"
      state={state}
      timezone="America/Los_Angeles"
      today="2026-12-01"
      initialDate={CHRISTMAS}
      onClose={vi.fn()}
      {...extra}
    />
  );
}

const pick = (name: string) => (name === "Booking only" ? chooseWhat(name) : chooseWhen(name));
function pickTo(date: string) {
  fireEvent.click(screen.getByRole("combobox", { name: "To" }));
  fireEvent.click(
    Array.from(document.querySelectorAll<HTMLElement>(`[data-date="${date}"]`)).at(-1)!
  );
}

describe("closing a date that is already closed (#8006)", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    resetFakeApi();
    fakeApi.floorPlanSections.list.mockResolvedValue([{ id: "sec-bar", name: "Bar" }]);
    fakeApi.availability.createClosureV2.mockResolvedValue({
      ruleId: "new",
      version: 8,
      changeId: "c",
      outcomes: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
    });
  });

  it("warns, naming the closure that already closes it, and still lets the Manager save", async () => {
    const { container, client } = renderDialog([closure()]);
    await waitFor(() => expect(client.isFetching()).toBe(0));
    await flushPending();

    expect(screen.getByText("Already closed")).toBeTruthy();
    expect(screen.getByText("Already closed on Fri, Dec 25: Whole venue.")).toBeTruthy();
    expect(screen.getByText(/Reopening one closure leaves the date closed/)).toBeTruthy();
    expect((await axe(container, AXE_OPTIONS)).violations).toEqual([]);

    fireEvent.click(screen.getByTestId("close-primary"));
    await waitFor(() => expect(fakeApi.availability.createClosureV2).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    await flushPending();
  });

  it("warns for the one date of several that is closed already, naming that date (#7981)", () => {
    renderDialog([closure()], { initialDate: null, initialDates: ["2026-12-24", CHRISTMAS] });
    expect(screen.getByText("Some dates are already closed")).toBeTruthy();
    expect(screen.getByText("Already closed on Fri, Dec 25: Whole venue.")).toBeTruthy();
  });

  it("names a longer closure by its span", () => {
    renderDialog([closure({ startsOn: "2026-12-24", endsOn: "2026-12-27" })]);
    expect(
      screen.getByText("Already closed on Fri, Dec 25: Whole venue · Thu, Dec 24 to Sun, Dec 27.")
    ).toBeTruthy();
  });

  it("says nothing on a date no closure touches", () => {
    renderDialog([closure({ startsOn: "2026-12-26", endsOn: "2026-12-26" })]);
    expect(screen.queryByText(/Already closed/)).toBeNull();
  });

  it("says which date of a range is closed, without calling the whole range closed", async () => {
    renderDialog([closure()], { initialDate: "2026-12-24" });
    pick("Date range");
    pickTo("2026-12-30");
    expect(screen.getByText("Some dates are already closed")).toBeTruthy();
    expect(screen.getByText("Already closed on Fri, Dec 25: Whole venue.")).toBeTruthy();
    expect(screen.queryByText("Already closed")).toBeNull();
    await waitFor(() => expect(screen.getByTestId("close-primary")).not.toBeDisabled());
  });

  it("does not warn of a service or a from-time closure when closing the whole venue", () => {
    const dinner = closure({ targetKind: "service", venueServiceId: "vs-dinner" });
    const fromSix = closure({ id: "later", window: { version: 1, from: 1080, to: 2880 } });
    renderDialog([dinner, fromSix]);
    expect(screen.queryByText(/already closed/i)).toBeNull();
  });

  it("does not warn of a closed venue when pausing a booking channel", async () => {
    renderDialog([closure()]);
    pick("Booking only");
    expect(screen.queryByText(/already closed/i)).toBeNull();
    await waitFor(() => expect(screen.getByTestId("close-primary")).not.toBeDisabled());
  });

  it("warns of the same channel paused already, naming the channel", () => {
    renderDialog([closure({ targetKind: "channel", channels: ["online"] })]);
    pick("Booking only");
    expect(screen.getByText("Already closed on Fri, Dec 25: Booking: Online.")).toBeTruthy();
  });

  it("names a repeating closure by its days", () => {
    renderDialog([
      closure({
        id: "fridays",
        startsOn: "2026-12-04",
        endsOn: "2027-01-29",
        repeatWeekdays: [5],
      }),
    ]);
    expect(
      screen.getByText(
        "Already closed on Fri, Dec 25: Whole venue · every Friday (Fri, Dec 4 to Fri, Jan 29)."
      )
    ).toBeTruthy();
  });

  it("lists a few dates and counts the rest", async () => {
    const year = closure({ startsOn: "2026-12-01", endsOn: "2027-06-30" });
    renderDialog([year], { initialDate: "2026-12-07" });
    pick("Date range");
    pickTo("2026-12-13");
    expect(
      screen.getByText(
        "Already closed on Mon, Dec 7, Tue, Dec 8, Wed, Dec 9 and 4 more dates: Whole venue · Tue, Dec 1 to Wed, Jun 30."
      )
    ).toBeTruthy();
    await waitFor(() => expect(document.querySelector('[data-date="2026-12-13"]')).toBeNull());
  });
});
