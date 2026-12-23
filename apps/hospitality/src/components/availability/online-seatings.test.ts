import { describe, expect, it } from "vitest";
import { listSlotsV2 } from "@mbe/availability";
import type { AvailabilityBlock, AvailabilityConfigV2, WeeklyScheduleService } from "@mbe/types";
import { onlineSeatingLeft } from "./online-seatings.js";

const TZ = "America/Los_Angeles";
const FRIDAY = "2026-11-13";
const SATURDAY = "2026-11-14";

const svcRow = (
  id: string,
  venueServiceId: string,
  opensAt: number,
  lastSeatingAt: number,
  closesAt: number
): WeeklyScheduleService => ({
  id,
  weeklyScheduleId: "sched-1",
  venueServiceId,
  weekday: 5, // Friday only
  opensAt,
  lastSeatingAt,
  closesAt,
  seating: { version: 1, interval: 15 },
  bookingTypes: ["online", "phone"],
});

const fixtureConfig = (...availabilityBlocks: AvailabilityBlock[]): AvailabilityConfigV2 => ({
  venueServices: [
    { id: "vs-lunch", name: "Lunch", position: 0 },
    { id: "vs-dinner", name: "Dinner", position: 1 },
  ],
  weeklySchedules: [{ id: "sched-1", name: "Regular", isDefault: true }],
  weeklyScheduleServices: [
    svcRow("ss-lunch", "vs-lunch", 690, 840, 900),
    svcRow("ss-dinner", "vs-dinner", 1020, 1290, 1380),
  ],
  dateExceptions: [],
  availabilityBlocks,
  availabilityBlockTables: [],
});

const block = (
  patch: Partial<Extract<AvailabilityBlock, { targetKind: "channel" }>> = {}
): AvailabilityBlock => ({
  id: "c",
  targetKind: "channel",
  channels: ["online"],
  startsOn: FRIDAY,
  endsOn: null,
  repeatWeekdays: [],
  excludedDates: [],
  source: "manual",
  ...patch,
});

const from = (minute: number) => ({ version: 1, from: minute, to: 2880 }) as const;

function engineSays(config: AvailabilityConfigV2, date: string, nowMinute: number): boolean {
  return listSlotsV2(
    { timezone: TZ, config, tables: [], reservations: [], holds: [], settings: null },
    date,
    1,
    "online",
    new Date(0)
  ).some((s) => s.minute >= nowMinute);
}

describe("onlineSeatingLeft agrees with the engine's listSlotsV2", () => {
  const fixed = fixtureConfig();
  const cases: readonly (readonly [string, AvailabilityConfigV2, string, number])[] = [
    ["an open day, in the morning", fixtureConfig(), FRIDAY, 9 * 60],
    ["an open day, after the last seating", fixtureConfig(), FRIDAY, 23 * 60],
    ["a day with no service", fixtureConfig(), SATURDAY, 9 * 60],
    [
      "an online pause from the first seating",
      fixtureConfig(block({ window: from(60) })),
      FRIDAY,
      30,
    ],
    ["an online pause from 6 PM", fixtureConfig(block({ window: from(18 * 60) })), FRIDAY, 10 * 60],
    [
      "an online pause from 6 PM, after 5:45",
      fixtureConfig(block({ window: from(18 * 60) })),
      FRIDAY,
      17 * 60 + 50,
    ],
    ["a whole-day online pause", fixtureConfig(block()), FRIDAY, 9 * 60],
    [
      "a phone pause from the first seating",
      fixtureConfig(block({ channels: ["phone"], window: from(60) })),
      FRIDAY,
      30,
    ],
    [
      "a venue closure from the first seating",
      fixtureConfig({
        id: "v",
        targetKind: "venue",
        startsOn: FRIDAY,
        endsOn: null,
        repeatWeekdays: [],
        excludedDates: [],
        window: from(60),
        source: "manual",
      }),
      FRIDAY,
      30,
    ],
    [
      "a dinner closure, after lunch",
      fixtureConfig({
        id: "d",
        targetKind: "service",
        venueServiceId: "vs-dinner",
        startsOn: FRIDAY,
        endsOn: null,
        repeatWeekdays: [],
        excludedDates: [],
        window: from(60),
        source: "manual",
      }),
      FRIDAY,
      16 * 60,
    ],
    [
      "services that take no online booking",
      {
        ...fixed,
        weeklyScheduleServices: fixed.weeklyScheduleServices.map((s) => ({
          ...s,
          bookingTypes: ["phone" as const],
        })),
      },
      FRIDAY,
      9 * 60,
    ],
    [
      "fixed seatings",
      {
        ...fixed,
        weeklyScheduleServices: fixed.weeklyScheduleServices.map((s) => ({
          ...s,
          seating: { version: 1 as const, fixed: [s.opensAt] },
        })),
      },
      FRIDAY,
      23 * 60,
    ],
  ];

  it.each(cases)("%s", (_name, config, date, minute) => {
    expect(onlineSeatingLeft(config, TZ, date, minute)).toBe(engineSays(config, date, minute));
  });
});
