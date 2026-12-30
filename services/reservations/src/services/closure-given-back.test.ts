import { describe, expect, it, vi } from "vitest";
import type { AvailabilityBlock, ClosureTargetV2, DateException } from "@mbe/types";
import { givenBackGuestsV2, givenBackPieces } from "./closure-given-back.js";

const range = (id: string, startsOn: string, endsOn?: string): DateException => ({
  id,
  kind: "closed",
  source: "manual",
  startsOn,
  endsOn: endsOn ?? startsOn,
});

const target = (exc: DateException): ClosureTargetV2 => ({ kind: "exception", exception: exc });

const spans = (replaced: DateException, next: DateException) =>
  givenBackPieces(replaced, next).map((p) => [p.startsOn, p.endsOn ?? null]);

describe("givenBackPieces", () => {
  const old = range("old", "2026-12-24", "2026-12-28");

  it("gives back the dates before and after a narrower edit", () => {
    expect(spans(old, range("new", "2026-12-25", "2026-12-26"))).toEqual([
      ["2026-12-24", "2026-12-24"],
      ["2026-12-27", "2026-12-28"],
    ]);
  });

  it("gives back nothing when the edit keeps or widens the dates", () => {
    expect(spans(old, range("new", "2026-12-24", "2026-12-28"))).toEqual([]);
    expect(spans(old, range("new", "2026-12-20", "2026-12-30"))).toEqual([]);
  });

  it("gives back the whole closure when the edit moves to other dates", () => {
    const whole = [["2026-12-24", "2026-12-28"]];
    expect(spans(old, range("new", "2027-01-05", "2027-01-06"))).toEqual(whole);
    expect(spans(old, range("new", "2026-12-01", "2026-12-02"))).toEqual(whole);
  });

  it("gives back the tail an open-ended block no longer covers", () => {
    const openBlock: AvailabilityBlock = {
      id: "old",
      targetKind: "venue",
      startsOn: "2026-12-24",
      endsOn: null,
      repeatWeekdays: [],
      excludedDates: [],
      window: null,
      source: "manual",
    };
    const boundedBlock: AvailabilityBlock = {
      ...openBlock,
      id: "new",
      endsOn: "2026-12-26",
    };
    expect(
      givenBackPieces(openBlock, boundedBlock).map((p) => [p.startsOn, p.endsOn ?? null])
    ).toEqual([["2026-12-27", null]]);
  });
});

describe("givenBackGuestsV2", () => {
  const input = (
    replaced: DateException,
    next: DateException,
    dateExceptions: DateException[] = [replaced]
  ) => ({
    venueId: "v1",
    stored: { dateExceptions, availabilityBlocks: [] },
    replaced: target(replaced),
    next: target(next),
    today: "2026-12-01",
    now: new Date("2026-12-01T12:00:00Z"),
    timezone: "UTC",
  });
  const old = range("old", "2026-12-24", "2026-12-26");

  it("finds the cancelled guests on the given-back date and the earliest date among them", async () => {
    const findMany = vi.fn().mockResolvedValue([
      { id: "o2", reservation: { date: new Date("2026-12-26T00:00:00Z") } },
      { id: "o1", reservation: { date: new Date("2026-12-25T00:00:00Z") } },
    ]);
    const found = await givenBackGuestsV2(
      { closureOutcome: { findMany } } as never,
      input(old, range("new", "2026-12-24", "2026-12-24"))
    );
    expect(found).toEqual({ ruleId: "old", outcomeIds: ["o2", "o1"], from: "2026-12-25" });
    expect(findMany.mock.calls[0]![0].where).toMatchObject({
      venueId: "v1",
      OR: [{ dateExceptionId: "old" }, { availabilityBlockId: "old" }],
      action: "cancel",
      reservation: {
        startTime: { gt: new Date("2026-12-01T12:00:00Z") },
        date: { gte: new Date("2026-12-25T00:00:00Z"), lte: new Date("2026-12-26T00:00:00Z") },
      },
    });
  });

  it("gives back every date when a closed day becomes special hours (#14263)", async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([{ id: "o1", reservation: { date: new Date("2026-12-24T00:00:00Z") } }]);
    const open: DateException = {
      id: "new",
      kind: "different_hours",
      source: "manual",
      startsOn: "2026-12-24",
      endsOn: "2026-12-26",
      services: null,
    };
    const found = await givenBackGuestsV2(
      { closureOutcome: { findMany } } as never,
      input(old, open)
    );
    expect(found).toEqual({ ruleId: "old", outcomeIds: ["o1"], from: "2026-12-24" });
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0]![0].where.reservation.date).toEqual({
      gte: new Date("2026-12-24T00:00:00Z"),
      lte: new Date("2026-12-26T00:00:00Z"),
    });
  });

  describe("a block edited to close something else on the same dates (#14263)", () => {
    const base = {
      startsOn: "2026-12-24",
      endsOn: "2026-12-24",
      repeatWeekdays: [],
      excludedDates: [],
      window: null,
      source: "manual" as const,
    };
    const guestsOf = async (replaced: AvailabilityBlock, next: AvailabilityBlock) => {
      const findMany = vi.fn().mockResolvedValue([
        {
          id: "o1",
          reservation: {
            date: new Date("2026-12-24T00:00:00Z"),
            startTime: new Date("2026-12-24T18:00:00Z"),
          },
        },
      ]);
      const found = await givenBackGuestsV2({ closureOutcome: { findMany } } as never, {
        ...input(old, old),
        stored: { dateExceptions: [], availabilityBlocks: [replaced] },
        replaced: { kind: "block", block: replaced },
        next: { kind: "block", block: next },
      });
      return found?.outcomeIds ?? null;
    };
    const venue: AvailabilityBlock = { ...base, id: "b1", targetKind: "venue" };
    const channels = (id: string, list: ("online" | "phone")[]): AvailabilityBlock => ({
      ...base,
      id,
      targetKind: "channel",
      channels: list,
    });

    it("gives the dates back when the new block closes less", async () => {
      expect(await guestsOf(venue, channels("b2", ["online"]))).toEqual(["o1"]);
      expect(
        await guestsOf(channels("b1", ["online", "phone"]), channels("b2", ["phone"]))
      ).toEqual(["o1"]);
    });

    it("gives nothing back when it still closes everything the old one did", async () => {
      expect(await guestsOf(channels("b1", ["online"]), { ...venue, id: "b2" })).toBeNull();
      expect(
        await guestsOf(channels("b1", ["online"]), channels("b2", ["online", "phone"]))
      ).toBeNull();
    });
  });

  describe("special hours edited to stay open longer (#14353)", () => {
    const hours = (id: string, closesAt: number, lastSeatingAt = closesAt - 60) =>
      ({
        id,
        kind: "different_hours",
        source: "manual",
        startsOn: "2026-12-24",
        endsOn: "2026-12-24",
        services: {
          version: 1,
          services: [
            {
              venueServiceId: "dinner",
              opensAt: 1020,
              lastSeatingAt,
              closesAt,
              seating: { version: 1, interval: 15 },
              bookingTypes: ["online", "phone"],
            },
          ],
        },
      }) as DateException;
    const told = (time: string, id: string, minutes = 60) => ({
      id,
      reservation: {
        date: new Date("2026-12-24T00:00:00Z"),
        startTime: new Date(`2026-12-24T${time}:00Z`),
        endTime: new Date(Date.parse(`2026-12-24T${time}:00Z`) + minutes * 60_000),
        partySize: 2,
        tableId: null,
      },
    });
    const idsOf = async (
      from: DateException,
      next: DateException,
      guests = [told("19:00", "seven"), told("21:00", "nine")]
    ) => {
      const findMany = vi.fn().mockResolvedValue(guests);
      const found = await givenBackGuestsV2({ closureOutcome: { findMany } } as never, {
        ...input(from, next),
        stored: {
          venueServices: [{ id: "dinner", name: "Dinner", position: 0 }],
          weeklySchedules: [{ id: "ws", name: "Regular", isDefault: true }],
          weeklyScheduleServices: [],
          dateExceptions: [from],
          availabilityBlocks: [],
          availabilityBlockTables: [],
        },
      });
      return found?.outcomeIds ?? null;
    };

    it("offers the guests the longer hours serve again, and only those", async () => {
      expect(await idsOf(hours("a", 18 * 60), hours("b", 20 * 60))).toEqual(["seven"]);
    });

    it("offers a guest whose start is served again, though they may stay past close", async () => {
      const late = [told("19:00", "long", 90)];
      expect(await idsOf(hours("a", 18 * 60), hours("b", 20 * 60), late)).toEqual(["long"]);
    });

    it("leaves out a guest cancelled for staying past close, while they still would", async () => {
      const long = [told("17:00", "long", 180)];
      expect(await idsOf(hours("a", 18 * 60), hours("b", 19 * 60), long)).toBeNull();
      expect(await idsOf(hours("a", 18 * 60), hours("b", 20 * 60), long)).toEqual(["long"]);
    });

    it("offers nobody whose time is still past the last seating", async () => {
      const [old, sameHours] = [hours("a", 23 * 60, 18 * 60), hours("b", 23 * 60, 18 * 60)];
      expect(await idsOf(old, sameHours)).toBeNull();
      expect(await idsOf(old, hours("b", 23 * 60, 20 * 60))).toEqual(["seven"]);
    });

    it("offers nobody when the hours do not reach them", async () => {
      expect(await idsOf(hours("a", 18 * 60), hours("b", 18 * 60 + 30))).toBeNull();
    });
  });

  describe("a block edited to close fewer hours or days of the same dates (#14280)", () => {
    const base = {
      id: "b1",
      targetKind: "venue" as const,
      startsOn: "2026-12-24",
      endsOn: "2026-12-26",
      repeatWeekdays: [],
      excludedDates: [] as string[],
      window: null,
      source: "manual" as const,
    };
    const told = (day: string, time: string, id: string) => ({
      id,
      reservation: {
        date: new Date(`${day}T00:00:00Z`),
        startTime: new Date(`${day}T${time}:00Z`),
        endTime: new Date(Date.parse(`${day}T${time}:00Z`) + 60 * 60_000),
      },
    });
    const idsOf = async (next: Partial<AvailabilityBlock>) => {
      const findMany = vi
        .fn()
        .mockResolvedValue([
          told("2026-12-24", "18:00", "evening"),
          told("2026-12-24", "22:30", "late"),
          told("2026-12-25", "18:00", "next-day"),
        ]);
      const nextBlock = { ...base, ...next, id: "b2" } as AvailabilityBlock;
      const found = await givenBackGuestsV2({ closureOutcome: { findMany } } as never, {
        ...input(old, old),
        stored: { dateExceptions: [], availabilityBlocks: [base] },
        replaced: { kind: "block", block: base },
        next: { kind: "block", block: nextBlock },
      });
      return found?.outcomeIds ?? null;
    };

    it("gives back a guest the new hours no longer close, and only that guest", async () => {
      expect(await idsOf({ window: { version: 1, from: 22 * 60, to: 24 * 60 } })).toEqual([
        "evening",
        "next-day",
      ]);
    });

    it("keeps a guest who starts before the hours and runs into them", async () => {
      const findMany = vi.fn().mockResolvedValue([
        {
          id: "run-into",
          reservation: {
            date: new Date("2026-12-24T00:00:00Z"),
            startTime: new Date("2026-12-24T21:00:00Z"),
            endTime: new Date("2026-12-24T23:00:00Z"),
          },
        },
      ]);
      const window = { version: 1 as const, from: 22 * 60, to: 24 * 60 };
      const before = { ...base, window } as AvailabilityBlock;
      const found = await givenBackGuestsV2({ closureOutcome: { findMany } } as never, {
        ...input(old, old),
        stored: { dateExceptions: [], availabilityBlocks: [before] },
        replaced: { kind: "block", block: before },
        next: { kind: "block", block: { ...before, id: "b2", endsOn: "2026-12-27" } },
      });
      expect(found).toBeNull();
    });

    it("gives back a guest on a date the new block skips or does not repeat on", async () => {
      expect(await idsOf({ excludedDates: ["2026-12-25"] })).toEqual(["next-day"]);
      expect(await idsOf({ repeatWeekdays: [4] })).toEqual(["next-day"]);
    });
  });

  describe("a venue-wide block edited to close one service or section (#14293)", () => {
    const base = {
      startsOn: "2026-12-24",
      endsOn: "2026-12-24",
      repeatWeekdays: [],
      excludedDates: [] as string[],
      window: null,
      source: "manual" as const,
    };
    const venue: AvailabilityBlock = { ...base, id: "b1", targetKind: "venue" };
    const seating = { version: 1 as const, interval: 30 };
    const service = (id: string, opensAt: number, closesAt: number) =>
      [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        id: `wss-${id}-${weekday}`,
        weeklyScheduleId: "ws",
        venueServiceId: id,
        weekday,
        opensAt,
        lastSeatingAt: closesAt - 60,
        closesAt,
        seating,
        bookingTypes: ["online" as const, "phone" as const],
      }));
    const config = {
      venueServices: [
        { id: "lunch", name: "Lunch", position: 0 },
        { id: "dinner", name: "Dinner", position: 1 },
      ],
      weeklySchedules: [{ id: "ws", name: "Regular", isDefault: true }],
      weeklyScheduleServices: [...service("lunch", 660, 840), ...service("dinner", 1020, 1380)],
      dateExceptions: [],
      availabilityBlocks: [venue],
      availabilityBlockTables: [],
    };
    const told = (id: string, time: string, tableId: string, joinedTo?: string) => ({
      id,
      reservation: {
        date: new Date("2026-12-24T00:00:00Z"),
        startTime: new Date(`2026-12-24T${time}:00Z`),
        endTime: new Date(Date.parse(`2026-12-24T${time}:00Z`) + 60 * 60_000),
        tableId,
        combination: joinedTo ? { members: [{ tableId }, { tableId: joinedTo }] } : null,
      },
    });
    const idsOf = async (
      next: Record<string, unknown>,
      rows = [told("lunch-guest", "12:00", "t1"), told("dinner-guest", "19:00", "t2")]
    ) => {
      const findMany = vi.fn().mockResolvedValue(rows);
      const found = await givenBackGuestsV2({ closureOutcome: { findMany } } as never, {
        ...input(old, old),
        stored: config as unknown as Parameters<typeof givenBackGuestsV2>[1]["stored"],
        sectionMembership: new Map([["patio", ["t1"]]]),
        replaced: { kind: "block", block: venue },
        next: {
          kind: "block",
          block: { ...base, id: "b2", ...next } as unknown as AvailabilityBlock,
        },
      });
      return found?.outcomeIds ?? null;
    };

    it("offers the notice only to guests whose service the new block no longer closes", async () => {
      expect(await idsOf({ targetKind: "service", venueServiceId: "dinner" })).toEqual([
        "lunch-guest",
      ]);
    });

    it("offers it only to guests seated outside the section the new block closes", async () => {
      expect(await idsOf({ targetKind: "section", sectionId: "patio" })).toEqual(["dinner-guest"]);
    });

    it("keeps a joined party whose second table is in the closed section (#14932)", async () => {
      const joined = told("joined-guest", "19:00", "t2", "t1");
      expect(await idsOf({ targetKind: "section", sectionId: "patio" }, [joined])).toBeNull();
    });
  });

  it("asks nothing when the edit gives back no date", async () => {
    const findMany = vi.fn();
    const found = await givenBackGuestsV2(
      { closureOutcome: { findMany } } as never,
      input(old, range("new", "2026-12-23", "2026-12-27"))
    );
    expect(found).toBeNull();
    expect(findMany).not.toHaveBeenCalled();
  });

  it("is null when no told guest is on a given-back date", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const found = await givenBackGuestsV2(
      { closureOutcome: { findMany } } as never,
      input(old, range("new", "2026-12-24", "2026-12-25"))
    );
    expect(found).toBeNull();
  });

  it("leaves out dates another closure still closes in full", async () => {
    const findMany = vi.fn();
    const other = range("other", "2026-12-20", "2026-12-31");
    const found = await givenBackGuestsV2(
      { closureOutcome: { findMany } } as never,
      input(old, range("new", "2026-12-24", "2026-12-25"), [old, other])
    );
    expect(found).toBeNull();
    expect(findMany).not.toHaveBeenCalled();
  });
});
