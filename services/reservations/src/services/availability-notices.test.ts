import { describe, expect, it } from "vitest";
import type { AvailabilityBlock, DateException } from "@mbe/types";
import { listSlotsV2, type BookingSnapshotV2 } from "@mbe/availability";
import {
  DEFAULT_CLOSURE_MESSAGE,
  PAUSED_CALL_MESSAGE,
  PAUSED_MESSAGE,
  dayNoticesV2 as noticesFor,
  isWaitlistPaused,
} from "./availability-notices.js";

const DATE = "2026-11-05"; // a Thursday
const NOW = new Date("2026-11-01T12:00:00Z");

/** The way the listing calls it: with the seatings `listSlotsV2` found. */
const dayNotices = (s: BookingSnapshotV2, date: string, phone: string | null) =>
  noticesFor(s, date, phone, listSlotsV2(s, date, 2, "online", NOW).length);

function snapshot(
  options: {
    availabilityBlocks?: AvailabilityBlock[];
    dateExceptions?: DateException[];
    weekdays?: number[];
    bookingTypes?: ("online" | "phone")[];
  } = {}
): BookingSnapshotV2 {
  const {
    availabilityBlocks = [],
    dateExceptions = [],
    weekdays = [0, 1, 2, 3, 4, 5, 6],
    bookingTypes = ["online", "phone"],
  } = options;
  return {
    timezone: "America/New_York",
    config: {
      venueServices: [{ id: "vs1", name: "Dinner", position: 0 }],
      weeklySchedules: [{ id: "ws1", name: "Regular week", isDefault: true }],
      weeklyScheduleServices: weekdays.map((weekday) => ({
        id: `wss-${weekday}`,
        weeklyScheduleId: "ws1",
        venueServiceId: "vs1",
        weekday,
        opensAt: 1020,
        lastSeatingAt: 1230,
        closesAt: 1320,
        seating: { version: 1, interval: 30 },
        bookingTypes,
      })),
      dateExceptions,
      availabilityBlocks,
      availabilityBlockTables: [],
    },
    tables: [],
    reservations: [],
    holds: [],
    settings: null,
  };
}

const block = (over: Partial<AvailabilityBlock> = {}): AvailabilityBlock =>
  ({
    id: "blk-1",
    targetKind: "venue",
    startsOn: DATE,
    endsOn: DATE,
    repeatWeekdays: [],
    excludedDates: [],
    window: null,
    source: "manual",
    ...over,
  }) as AvailabilityBlock;

const pause = (over: Partial<AvailabilityBlock> = {}): AvailabilityBlock =>
  block({ id: "p1", targetKind: "channel", channels: ["online"], endsOn: null, ...over });

describe("isWaitlistPaused (#14447)", () => {
  const at = (time: string) => new Date(`${DATE}T${time}:00-05:00`);
  const paused = (over: Partial<AvailabilityBlock>, now: Date) =>
    isWaitlistPaused(
      snapshot({ availabilityBlocks: [block({ targetKind: "channel", ...over })] }),
      DATE,
      now
    );

  it("is paused all day by a whole-day waitlist pause, and not by another channel's", () => {
    expect(paused({ channels: ["waitlist"] }, at("19:00"))).toBe(true);
    expect(paused({ channels: ["online", "phone"] }, at("19:00"))).toBe(false);
  });

  it("is paused only while a part-day pause runs", () => {
    const evening = {
      channels: ["waitlist"],
      window: { version: 1, from: 1080, to: 1200 },
    } as Partial<AvailabilityBlock>;
    expect(paused(evening, at("17:59"))).toBe(false);
    expect(paused(evening, at("18:00"))).toBe(true);
    expect(paused(evening, at("20:00"))).toBe(false);
  });
});

describe("dayNoticesV2", () => {
  it("says nothing on an ordinary open day", () => {
    expect(dayNotices(snapshot(), DATE, null)).toEqual({});
  });

  it("reports a weekday the regular week does not cover as closed", () => {
    const closedThursday = snapshot({ weekdays: [0] });
    expect(dayNotices(closedThursday, DATE, null)).toEqual({
      closure: { message: DEFAULT_CLOSURE_MESSAGE, isDefault: true, allDay: true },
    });
  });

  it("says nothing for a venue that never set hours (staff may take phone bookings)", () => {
    const empty = snapshot({ weekdays: [] });
    expect(noticesFor(empty, DATE, null, 0, true)).toEqual({});
  });

  it("keeps a closed weekday selectable when a different_hours exception opens it", () => {
    const s = snapshot({
      weekdays: [0],
      dateExceptions: [
        {
          id: "ex1",
          kind: "different_hours",
          startsOn: DATE,
          endsOn: DATE,
          services: {
            version: 1,
            services: [
              {
                venueServiceId: "vs1",
                opensAt: 1020,
                lastSeatingAt: 1230,
                closesAt: 1320,
                seating: { version: 1, interval: 30 },
                bookingTypes: ["online", "phone"],
              },
            ],
          },
          source: "manual",
        },
      ],
    });
    expect(dayNotices(s, DATE, null)).toEqual({});
  });

  it("carries the closure's guest message on a closed date", () => {
    const notices = dayNotices(
      snapshot({ availabilityBlocks: [block({ guestMessage: "Closed for a private event" })] }),
      DATE,
      null
    );
    expect(notices).toEqual({ closure: { message: "Closed for a private event", allDay: true } });
  });

  it("falls back to a default message when the closure has none", () => {
    expect(dayNotices(snapshot({ availabilityBlocks: [block()] }), DATE, null)).toEqual({
      closure: { message: DEFAULT_CLOSURE_MESSAGE, isDefault: true, allDay: true },
    });
  });

  it("is not a closure when a windowed block leaves seatings open", () => {
    const partial = block({ window: { version: 1, from: 1200, to: 1260 } });
    expect(dayNotices(snapshot({ availabilityBlocks: [partial] }), DATE, null)).toEqual({});
  });

  it("reports an open-ended online pause with the phone while phone booking is open", () => {
    expect(dayNotices(snapshot({ availabilityBlocks: [pause()] }), DATE, "555-0100")).toEqual({
      bookingPaused: { message: PAUSED_CALL_MESSAGE, isDefault: true, phone: "555-0100" },
    });
  });

  it("shows the pause's guest message, and no phone when phone booking is closed too", () => {
    const both = pause({
      channels: ["online", "phone"],
      guestMessage: "Back in spring",
    });
    expect(dayNotices(snapshot({ availabilityBlocks: [both] }), DATE, "555-0100")).toEqual({
      bookingPaused: { message: "Back in spring" },
    });
  });

  it("uses the no-phone default when the venue has no phone", () => {
    expect(dayNotices(snapshot({ availabilityBlocks: [pause()] }), DATE, null)).toEqual({
      bookingPaused: { message: PAUSED_MESSAGE, isDefault: true },
    });
  });

  it("treats a dated online-only block as a closure, not a pause", () => {
    const dated = pause({ endsOn: DATE, guestMessage: "Phone only today" });
    expect(dayNotices(snapshot({ availabilityBlocks: [dated] }), DATE, "555-0100")).toEqual({
      closure: { message: "Phone only today" },
    });
  });

  it.each([
    ["a weekday with no service", snapshot({ weekdays: [0] })],
    ["a whole-day venue block", snapshot({ availabilityBlocks: [block()] })],
  ])("marks %s as closed all day", (_label, closed) => {
    expect(dayNotices(closed, DATE, null).closure?.allDay).toBe(true);
  });

  it("does not mark an online-only closure as all day, since the venue is still open", () => {
    const dated = pause({ endsOn: DATE });
    expect(dayNotices(snapshot({ availabilityBlocks: [dated] }), DATE, null).closure).toEqual({
      message: DEFAULT_CLOSURE_MESSAGE,
      isDefault: true,
    });
  });
});
