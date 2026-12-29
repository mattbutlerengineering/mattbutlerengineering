import { describe, expect, it } from "vitest";
import type { AvailabilityConfigV2, WeeklyScheduleService } from "@mbe/types";
import {
  closureDetail,
  readDetail,
  reopenedDetail,
  revertedDetail,
  tonightDetail,
  tonightEndedDetail,
} from "./availability-change-detail.js";
import { configSavedDetailV2 } from "./availability-config-plan-v2.js";

const TODAY = "2026-11-03";
const EMPTY: AvailabilityConfigV2 = {
  venueServices: [],
  weeklySchedules: [],
  weeklyScheduleServices: [],
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

describe("change detail builders", () => {
  it("counts the rows of a config save", () => {
    const part = (n: number) => ({ weeklySchedules: new Array(n).fill({}) });
    expect(
      configSavedDetailV2(
        { create: part(2), update: part(0), remove: part(1) } as never,
        EMPTY,
        EMPTY,
        TODAY
      )
    ).toEqual({ code: "config_saved", added: 2, changed: 0, removed: 1 });
  });

  it("words a closure with its span and what became of the bookings", () => {
    const counts = { cancel: 2, move: 1, keep_notify: 3, keep_silent: 1 } as never;
    expect(closureDetail({ startsOn: "2026-12-24", endsOn: "2026-12-26" }, counts)).toEqual({
      code: "closure_saved",
      startsOn: "2026-12-24",
      endsOn: "2026-12-26",
      cancelled: 2,
      moved: 1,
      kept: 4,
    });
  });

  it("gives a close-early its own code, and an open end as null", () => {
    const counts = { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 } as never;
    expect(
      closureDetail({ source: "tonight", startsOn: "2026-12-24", endsOn: undefined }, counts)
    ).toMatchObject({ code: "close_early_saved", endsOn: null });
  });

  it("names a reopened closure by its first and last day, null for an open end", () => {
    expect(reopenedDetail({ startsOn: "2026-12-24", endsOn: "2026-12-24" })).toEqual({
      code: "closure_reopened",
      startsOn: "2026-12-24",
      endsOn: "2026-12-24",
    });
    expect(reopenedDetail({ startsOn: "2026-12-24", endsOn: undefined })).toEqual({
      code: "closure_reopened",
      startsOn: "2026-12-24",
      endsOn: null,
    });
  });

  it("gives each Tonight change a code, with the number it needs", () => {
    expect(tonightDetail({ type: "pause_online" } as never)).toEqual({
      code: "tonight_pause_online",
    });
    expect(tonightDetail({ type: "close_early" } as never)).toEqual({
      code: "tonight_close_early",
    });
    expect(tonightDetail({ type: "stop_window" } as never)).toEqual({
      code: "tonight_stop_window",
    });
    expect(tonightDetail({ type: "block_tables", tableIds: ["a", "b"] } as never)).toEqual({
      code: "tonight_block_tables",
      tables: 2,
    });
    expect(tonightDetail({ type: "pacing", covers: 12 } as never)).toEqual({
      code: "tonight_pacing",
      covers: 12,
    });
    expect(tonightEndedDetail()).toEqual({ code: "tonight_ended" });
  });

  it("marks a revert of a change that has a detail, and gives none for one that has not", () => {
    expect(revertedDetail({ code: "config_saved", added: 1, changed: 0, removed: 0 })).toEqual({
      code: "config_saved",
      added: 1,
      changed: 0,
      removed: 0,
      reverted: true,
    });
    expect(revertedDetail(null)).toBeNull();
    expect(revertedDetail("garbage")).toBeNull();
  });

  describe("a save that changes the regular week", () => {
    const hours = { opensAt: 1020, lastSeatingAt: 1260, closesAt: 1320 };
    const row = (
      weekday: number,
      over: Partial<WeeklyScheduleService> = {}
    ): WeeklyScheduleService => ({
      id: `wss-${weekday}`,
      weeklyScheduleId: "ws-reg",
      venueServiceId: "vs-dinner",
      weekday,
      ...hours,
      seating: { version: 1, interval: 15 },
      bookingTypes: ["online", "phone"],
      ...over,
    });
    const fullWeek = (over: (weekday: number) => Partial<WeeklyScheduleService> = () => ({})) =>
      [0, 1, 2, 3, 4, 5, 6].map((d) => row(d, over(d)));
    const config = (
      rows: WeeklyScheduleService[],
      over: Partial<AvailabilityConfigV2> = {}
    ): AvailabilityConfigV2 => ({
      venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
      weeklySchedules: [{ id: "ws-reg", name: "Regular", isDefault: true }],
      weeklyScheduleServices: rows,
      dateExceptions: [],
      availabilityBlocks: [],
      availabilityBlockTables: [],
      ...over,
    });
    const diff = { create: {}, update: { weeklyScheduleServices: [{}] }, remove: {} } as never;

    it("names Friday alone when only Friday's close changed", () => {
      const before = config(fullWeek((d) => (d === 5 ? { closesAt: 1380 } : {})));
      const after = config(fullWeek((d) => (d === 5 ? { closesAt: 1410 } : {})));
      expect(configSavedDetailV2(diff, before, after, TODAY)).toMatchObject({
        code: "regular_week_changed",
        startsOn: TODAY,
        weekdays: [5],
      });
    });

    it("names every weekday a saved uniform week newly runs on", () => {
      expect(configSavedDetailV2(diff, EMPTY, config(fullWeek()), TODAY)).toMatchObject({
        code: "regular_week_changed",
        startsOn: TODAY,
        weekdays: [0, 1, 2, 3, 4, 5, 6],
      });
    });

    it("is config_saved when a service is only renamed", () => {
      const before = config(fullWeek());
      const after = config(fullWeek(), {
        venueServices: [{ id: "vs-dinner", name: "Supper", position: 0 }],
      });
      expect(
        configSavedDetailV2(
          { create: {}, update: { venueServices: [{}] }, remove: {} } as never,
          before,
          after,
          TODAY
        )
      ).toEqual({ code: "config_saved", added: 0, changed: 1, removed: 0 });
    });

    it("is config_saved when only a non-default schedule's hours change", () => {
      const alternate = (closesAt: number) =>
        config([...fullWeek(), row(5, { id: "wss-alt-5", weeklyScheduleId: "ws-alt", closesAt })], {
          weeklySchedules: [
            { id: "ws-reg", name: "Regular", isDefault: true },
            { id: "ws-alt", name: "Summer", isDefault: false },
          ],
        });
      expect(configSavedDetailV2(diff, alternate(1380), alternate(1410), TODAY)).toMatchObject({
        code: "config_saved",
      });
    });

    describe("once a dated change has taken over (#14500)", () => {
      const week = (regularClose: number, springClose: number, endsOn: string | null = null) =>
        config(
          [
            row(5, { closesAt: regularClose }),
            row(5, { id: "wss-spring-5", weeklyScheduleId: "ws-spring", closesAt: springClose }),
          ],
          {
            weeklySchedules: [
              { id: "ws-reg", name: "Regular", isDefault: true },
              { id: "ws-spring", name: "Spring", isDefault: false },
            ],
            dateExceptions: [
              {
                id: "ex-spring",
                kind: "use_schedule",
                startsOn: "2026-10-01",
                endsOn,
                scheduleId: "ws-spring",
                source: "manual",
              },
            ],
          }
        );

      it("names the days edited in the week in force", () => {
        expect(configSavedDetailV2(diff, week(1380, 1380), week(1380, 1410), TODAY)).toMatchObject({
          code: "regular_week_changed",
          weekdays: [5],
        });
      });

      it("is config_saved when only the hours it replaced change", () => {
        expect(configSavedDetailV2(diff, week(1380, 1380), week(1410, 1380), TODAY)).toMatchObject({
          code: "config_saved",
        });
      });

      it("still reads a season as a season", () => {
        const end = "2026-11-30";
        expect(
          configSavedDetailV2(diff, week(1380, 1380, end), week(1380, 1410, end), TODAY)
        ).toMatchObject({ code: "config_saved" });
      });
    });

    it("ignores a row's id and bookingTypes order: the same week saved again is config_saved", () => {
      const before = config(fullWeek());
      const after = config(
        fullWeek((d) => ({ id: `wss-other-${d}`, bookingTypes: ["phone", "online"] }))
      );
      expect(configSavedDetailV2(diff, before, after, TODAY)).toMatchObject({
        code: "config_saved",
      });
    });
  });

  it("reads a stored detail, and refuses what is not one", () => {
    expect(readDetail({ code: "tonight_ended" })).toEqual({ code: "tonight_ended" });
    expect(readDetail(null)).toBeNull();
    expect(readDetail({ nope: 1 })).toBeNull();
  });
});
