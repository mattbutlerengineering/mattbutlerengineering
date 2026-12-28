import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { AvailabilityBlock } from "@mbe/types";
import { fixtureConfigV2 } from "./test-fixture-v2.js";

const config = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenueId: "venue-1",
    selectedVenue: { id: "venue-1", ianaTimezone: "America/New_York", currencyCode: "USD" },
  }),
}));
vi.mock("../../hooks/useAvailabilityV2.js", () => ({
  useAvailabilityConfigV2: () => ({ data: config.value }),
}));

import { OnlinePausedPill } from "./OnlinePausedPill.js";

const FROM_SIX: AvailabilityBlock = {
  id: "pause-1",
  targetKind: "channel",
  channels: ["online"],
  startsOn: "2026-11-13",
  endsOn: null,
  repeatWeekdays: [],
  excludedDates: [],
  window: { version: 1, from: 18 * 60, to: 2880 },
  source: "manual",
};

/** Saturday's dinner runs to 2 AM. */
const LATE_NIGHT = { weekdays: [6], dinnerEnds: { lastSeatingAt: 1500, closesAt: 1560 } };

const renderAt = (iso: string, rule = FROM_SIX, hours?: Parameters<typeof fixtureConfigV2>[0]) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
  config.value = {
    config: fixtureConfigV2({ availabilityBlocks: [rule], weekdays: [5], ...hours }),
    version: 7,
    source: "rows",
  };
  render(<OnlinePausedPill />);
};

describe("OnlinePausedPill (#8032)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not say paused while a pause waits for its time: online booking is open", () => {
    renderAt("2026-11-14T10:00:00-05:00");
    expect(screen.queryByText(/Online booking paused/)).toBeNull();
  });

  it("says paused when its time takes every online seating of the day", () => {
    renderAt("2026-11-13T09:00:00-05:00", {
      ...FROM_SIX,
      window: { version: 1, from: 10 * 60, to: 2880 },
    });
    expect(screen.getByText("Online booking paused · No end date")).toBeTruthy();
  });

  it("says paused once its time has come", () => {
    renderAt("2026-11-14T19:00:00-05:00");
    expect(screen.getByText("Online booking paused · No end date")).toBeTruthy();
  });

  describe("a pause the Pause dialog marked, with an end (#8687)", () => {
    const TONIGHT: AvailabilityBlock = {
      ...FROM_SIX,
      id: "pause-2",
      startsOn: "2026-11-14",
      endsOn: "2026-11-14",
      window: null,
      source: "pause",
    };

    it("says Tonight's pause ends tomorrow", () => {
      renderAt("2026-11-14T19:00:00-05:00", TONIGHT);
      expect(screen.getByText("Online booking paused · Until tomorrow")).toBeTruthy();
    });

    it("still says so after midnight while that night runs (#14394)", () => {
      // Saturday night runs to 2 AM; it is 12:30 AM on Sunday.
      renderAt("2026-11-15T00:30:00-05:00", TONIGHT, LATE_NIGHT);
      expect(screen.getByText("Online booking paused · Until tomorrow")).toBeTruthy();
    });

    it("shows nothing once that night is over (#14394)", () => {
      renderAt("2026-11-15T03:00:00-05:00", TONIGHT, LATE_NIGHT);
      expect(screen.queryByText(/Online booking paused/)).toBeNull();
    });

    it("names the date a dated pause runs to", () => {
      renderAt("2026-11-14T19:00:00-05:00", { ...TONIGHT, endsOn: "2026-11-20" });
      expect(screen.getByText(/Online booking paused · Until .*20/)).toBeTruthy();
    });

    it("shows nothing for the same closure when Close... made it", () => {
      renderAt("2026-11-14T19:00:00-05:00", { ...TONIGHT, source: "manual" });
      expect(screen.queryByText(/Online booking paused/)).toBeNull();
    });
  });

  it("says the pause has no end, since it only ever shows one the Pause button created open-ended (#8687)", () => {
    renderAt("2026-11-14T19:00:00-05:00");
    expect(screen.getByText(/no end date/i)).toBeTruthy();
  });
});
