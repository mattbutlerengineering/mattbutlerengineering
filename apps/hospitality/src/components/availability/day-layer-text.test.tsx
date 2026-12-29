import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { resolveDayV2 } from "@mbe/availability";
import type { AvailabilityBlock, DateException } from "@mbe/types";
import { localeRuntime } from "../../i18n/runtime.js";
import frCA from "../../i18n/catalogs/fr-CA.json";
import { DayBody } from "./AvailabilityDayDrawer.js";
import { fixtureConfigV2, TEST_TZ } from "./test-fixture-v2.js";

const DATE = "2026-10-30"; // Friday

const COMMON = {
  startsOn: DATE,
  endsOn: DATE,
  repeatWeekdays: [],
  excludedDates: [],
  source: "manual",
} satisfies Omit<AvailabilityBlock, "id" | "targetKind">;

const BLOCKS: AvailabilityBlock[] = [
  {
    ...COMMON,
    id: "blk-late",
    targetKind: "venue",
    window: { version: 1, from: 1320, to: 2880 },
  },
  { ...COMMON, id: "blk-bar", targetKind: "section", sectionId: "sec-bar" },
  { ...COMMON, id: "blk-patio", targetKind: "section", sectionId: "sec-gone" },
  { ...COMMON, id: "blk-online", targetKind: "channel", channels: ["online", "phone"] },
  { ...COMMON, id: "blk-lunch", targetKind: "service", venueServiceId: "vs-lunch" },
];

const PACING: DateException = {
  id: "ex-pacing",
  kind: "different_hours",
  startsOn: DATE,
  endsOn: DATE,
  source: "tonight",
  services: null,
  pacingCap: 1,
};

function layersOf(
  dateExceptions: readonly DateException[],
  availabilityBlocks: readonly AvailabilityBlock[]
): string[] {
  const config = fixtureConfigV2({ dateExceptions, availabilityBlocks });
  render(
    <DayBody
      day={resolveDayV2({ timezone: TEST_TZ, config }, DATE)}
      date={DATE}
      dateExceptions={config.dateExceptions}
      availabilityBlocks={config.availabilityBlocks}
      sectionNames={new Map([["sec-bar", "Bar"]])}
      alwaysShowStack
    />
  );
  return within(screen.getByRole("list"))
    .getAllByRole("listitem")
    .map((item) => Array.from(item.children, (part) => part.textContent).join(" | "));
}

describe("the layers of a day", () => {
  afterEach(async () => {
    await act(() => localeRuntime.i18n.changeLanguage("en-US"));
  });

  it("names the closed section, and says an open-ended window runs to close", () => {
    expect(layersOf([], BLOCKS)).toEqual([
      "Regular week | Lunch 11:30 AM – 3:00 PM, Dinner 5:00 PM – 11:00 PM",
      "Closed | 10:00 PM – close",
      "Bar closed | All day",
      "A section closed | All day",
      "online and phone booking closed | All day",
      "Lunch closed | All day",
    ]);
  });

  it("reads in the Manager's language", async () => {
    localeRuntime.i18n.addResourceBundle("fr-CA", "translation", frCA, true, true);
    await localeRuntime.i18n.changeLanguage("fr-CA");
    const layers = layersOf([PACING], BLOCKS);
    expect(layers).toHaveLength(7);
    expect(layers[0]).toMatch(/^Regular week \| Lunch 11 h 30 – 15 h/);
    expect(layers[1]).toBe("Ce soir | Cadence de 1 couvert");
    expect(layers.slice(3)).toEqual([
      "Bar fermée | Toute la journée",
      "Une section : fermée | Toute la journée",
      "Réservation fermée : en ligne et par téléphone | Toute la journée",
      "Fermé : Lunch | Toute la journée",
    ]);
  });

  it("words the rules that replace a day's hours", () => {
    const hours: DateException = {
      id: "ex-late",
      kind: "different_hours",
      startsOn: DATE,
      endsOn: DATE,
      source: "manual",
      services: {
        version: 1,
        services: [
          {
            venueServiceId: "vs-dinner",
            opensAt: 1020,
            lastSeatingAt: 1470,
            closesAt: 1500,
            seating: { version: 1, interval: 15 },
            bookingTypes: ["online"],
          },
        ],
      },
    };
    expect(layersOf([hours], [])[1]).toBe("Special hours | Dinner 5:00 PM – 1:00 AM (next day)");
  });

  it("calls a pacing cap tonight's only while it is a tonight change", () => {
    expect(layersOf([PACING], [])[1]).toBe("Tonight | Pacing 1 cover");
    cleanup();
    expect(layersOf([{ ...PACING, source: "manual" }], [])[1]).toBe(
      "Special hours | Pacing 1 cover"
    );
  });

  it("words a day closed by a rule", () => {
    const closed: DateException = {
      id: "ex-closed",
      kind: "closed",
      startsOn: DATE,
      endsOn: DATE,
      source: "manual",
    };
    expect(layersOf([closed], [])[1]).toBe("Closed | All day");
  });

  it("names the schedule a day borrows its hours from", () => {
    const borrowed: DateException = {
      id: "ex-borrowed",
      kind: "use_schedule",
      scheduleId: "sched-1",
      startsOn: DATE,
      endsOn: DATE,
      source: "manual",
    };
    expect(layersOf([borrowed], [])[1]).toMatch(/^Use Regular week \| Lunch 11:30 AM/);
  });
});
