import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";
import type { AvailabilityConfigState, DateRule } from "@mbe/types";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});

import type { VenueContextValue } from "../../contexts/venue-context-object.js";
import { AVAILABILITY_CONFIG_QUERY_KEY } from "../../hooks/useAvailability.js";
import { fakeApi, renderWithApi, resetFakeApi } from "./closure-api-test-helpers.js";
import { OnlinePausedBanner } from "./OnlinePausedBanner.js";
import { fixtureConfig } from "./resolved-day-fixtures.js";

const pause = (bookingTypes: DateRule["bookingTypes"]): DateRule => ({
  id: "pause-1",
  kind: "closure",
  targetKind: "booking",
  bookingTypes,
  startsOn: "2026-12-01",
  endsOn: null,
});

function renderBanner(rule: DateRule) {
  const state: AvailabilityConfigState = {
    config: fixtureConfig(rule),
    version: 7,
    source: "rows",
  };
  return renderWithApi(
    <OnlinePausedBanner venueId="venue-1" state={state} rule={rule} canResume />,
    null
  );
}

/** What a refresh after a lost race refetches first. */
const CONFIG_QUERY = { queryKey: [AVAILABILITY_CONFIG_QUERY_KEY] };

describe("OnlinePausedBanner Resume (#7978)", () => {
  beforeEach(() => {
    resetFakeApi();
  });

  it("removes the whole pause when online is its only channel", async () => {
    renderBanner(pause(["online"]));
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(fakeApi.availability.reopenClosure).toHaveBeenCalledTimes(1));
    expect(fakeApi.availability.reopenClosure.mock.calls[0]![1]).toBe("pause-1");
    expect(fakeApi.availability.saveConfig).not.toHaveBeenCalled();
  });

  it("keeps phone and waitlist paused when the pause also covered them", async () => {
    renderBanner(pause(["online", "phone", "waitlist"]));
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(fakeApi.availability.saveConfig).toHaveBeenCalledTimes(1));
    const body = fakeApi.availability.saveConfig.mock.calls[0]![1];
    expect(body.expectedVersion).toBe(7);
    expect(body.changes.upsert.dateRules).toEqual([
      expect.objectContaining({ id: "pause-1", bookingTypes: ["phone", "waitlist"] }),
    ]);
    expect(fakeApi.availability.reopenClosure).not.toHaveBeenCalled();
    expect(await screen.findByText("Online booking resumed")).toBeTruthy();
  });

  it("reloads on a version conflict, so a retry is not stuck on the same version", async () => {
    fakeApi.availability.saveConfig.mockRejectedValue(
      new ApiClientError(
        {
          type: "about:blank",
          title: "Conflict",
          status: 409,
          detail: "Availability changed since you loaded it.",
          code: "version-conflict",
        } as never,
        "PUT",
        "config"
      )
    );
    const { invalidate } = renderBanner(pause(["online", "phone"]));
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith(CONFIG_QUERY));
    expect(
      invalidate.mock.calls.filter(([f]) => f?.queryKey?.[0] === AVAILABILITY_CONFIG_QUERY_KEY)
    ).toHaveLength(1);
  });

  it("does not reload on a failure that says nothing about the version", async () => {
    fakeApi.availability.saveConfig.mockRejectedValue(new TypeError("Failed to fetch"));
    const { invalidate } = renderBanner(pause(["online", "phone"]));
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(await screen.findByText(/Can't reach/)).toBeTruthy();
    expect(invalidate).not.toHaveBeenCalledWith(CONFIG_QUERY);
  });

  it("keeps a failed resume beside the banner, not only in a toast (ADR-057)", async () => {
    fakeApi.availability.saveConfig.mockRejectedValue(new TypeError("Failed to fetch"));
    renderBanner(pause(["online", "phone"]));
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    const region = await screen.findByTestId("online-paused");
    const alert = await within(region).findByText("Couldn't resume online booking");
    expect(alert).toBeTruthy();
    expect(within(region).getByText(/Can't reach/)).toBeTruthy();
  });

  it("clears the failure when a retry starts", async () => {
    fakeApi.availability.saveConfig.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    renderBanner(pause(["online", "phone"]));
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    const region = await screen.findByTestId("online-paused");
    await within(region).findByText("Couldn't resume online booking");
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() =>
      expect(within(region).queryByText("Couldn't resume online booking")).toBeNull()
    );
  });
});

describe("OnlinePausedBanner for a pause waiting for its time (#8032)", () => {
  const fromSix: DateRule = {
    ...pause(["online"]),
    startsOn: "2026-11-13",
    window: { version: 1, from: 18 * 60, to: 2880 },
  };
  const VENUE = {
    selectedVenue: { id: "venue-1", ianaTimezone: "America/New_York", currencyCode: "USD" },
  } as VenueContextValue;
  const renderAt = (iso: string, rule = fromSix, ...others: DateRule[]) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(iso));
    renderWithApi(
      <OnlinePausedBanner
        venueId="venue-1"
        state={{ config: fixtureConfig(rule, ...others), version: 7, source: "rows" }}
        rule={rule}
        canResume
      />,
      VENUE
    );
  };
  beforeEach(() => {
    resetFakeApi();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("says when it starts, and offers its removal, while earlier seatings remain", async () => {
    renderAt("2026-11-13T10:00:00-05:00"); // Friday, the fixture's open day, 10:00 AM at the venue
    expect(
      screen.getByText(
        "Online seatings from 6:00 PM are paused every day. Earlier seatings stay open."
      )
    ).toBeTruthy();
    expect(screen.queryByText("Online booking paused")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Remove pause" }));

    await waitFor(() =>
      expect(fakeApi.availability.reopenClosure).toHaveBeenCalledWith(
        "venue-1",
        "pause-1",
        false,
        undefined,
        { rule: expect.objectContaining({ id: "pause-1" }), children: [] },
        undefined
      )
    );
    expect(await screen.findByText("Online booking pause removed")).toBeTruthy();
  });

  describe("with no online seating left today, for a reason other than a pause", () => {
    const BARE = "Online seatings from 6:00 PM are paused every day.";

    it("claims nothing about earlier seatings on a day with no service", () => {
      renderAt("2026-11-14T10:00:00-05:00"); // Saturday: the fixture has no service
      expect(screen.getByText(BARE)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Remove pause" })).toBeTruthy();
    });

    it("claims nothing about earlier seatings when the venue is closed today", () => {
      const closed = {
        ...pause(["online"]),
        id: "venue",
        targetKind: "venue",
        bookingTypes: undefined,
        startsOn: "2026-11-13",
        endsOn: "2026-11-13",
      } as DateRule;
      renderAt("2026-11-13T10:00:00-05:00", fromSix, closed);
      expect(screen.getByText(BARE)).toBeTruthy();
    });
  });

  it("reads as paused when its time takes every online seating of the day", () => {
    // Friday, the fixture's open day: a pause from 10:00 AM comes before lunch and dinner.
    renderAt("2026-11-13T09:00:00-05:00", {
      ...fromSix,
      window: { version: 1, from: 10 * 60, to: 2880 },
    });
    expect(screen.getByText("Online booking paused")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
  });

  it("reads as paused once its time has come", () => {
    renderAt("2026-11-14T19:00:00-05:00");
    expect(screen.getByText("Online booking paused")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
  });

  describe("a pause the Pause dialog marked, with an end (#8687)", () => {
    const dated: DateRule = {
      ...pause(["online"]),
      startsOn: "2026-11-14",
      endsOn: "2026-11-14",
      origin: "pause",
    };

    it("says Tonight's pause ends tomorrow and offers Resume", () => {
      renderAt("2026-11-14T19:00:00-05:00", dated);
      expect(screen.getByText("Online booking paused")).toBeTruthy();
      expect(screen.getByText(/Until tomorrow/)).toBeTruthy();
      expect(screen.queryByText(/No end date/)).toBeNull();
      expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
    });

    it("names the last date of a dated pause", () => {
      renderAt("2026-11-14T19:00:00-05:00", { ...dated, endsOn: "2026-11-20" });
      expect(screen.getByText(/Until .*20/)).toBeTruthy();
    });
  });

  it("says the pause has no end, since Resume only ever shows one it created open-ended (#8687)", () => {
    renderAt("2026-11-14T19:00:00-05:00");
    expect(screen.getByText("No end date — resume it when you're ready.")).toBeTruthy();
  });
});
