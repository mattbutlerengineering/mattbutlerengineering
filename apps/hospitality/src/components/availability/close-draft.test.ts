import { describe, expect, it } from "vitest";
import type { AvailabilityBlock, ClosureImpactGroup, DateException } from "@mbe/types";
import { defaultT } from "../../i18n/default-t.js";
import { formatCalendarDate, formatLocalTime } from "../../utils/format.js";
import { fixtureConfigV2 } from "./test-fixture-v2.js";
import {
  actionsFor,
  shownOnlinePause,
  buildCloseBlock,
  buildCloseBlocks,
  toggleDate,
  closedDates,
  closeWhenId,
  decisionsReady,
  isPauseInForce,
  isUrgent,
  outcomeCounts,
  replacedSpecialDate,
  settleStartMinute,
  startMinutes,
  toDecisions,
  unmovable,
  validateClose,
  willHaveStepTwo,
  withoutChoicesFor,
  type CloseForm,
} from "./close-draft.js";
import {
  closeButtonText,
  closeIncompleteText,
  closeToastText,
  type ToastOutcome,
} from "./close-text.js";

const TODAY = "2026-12-01";
const TZ = "America/Los_Angeles";

const form = (patch: Partial<CloseForm> = {}): CloseForm => ({
  what: { kind: "venue" },
  when: { kind: "date", date: "2026-12-24" },
  fromMinute: null,
  staffNote: "",
  guestMessage: "",
  ...patch,
});

const group = (patch: Partial<ClosureImpactGroup> = {}): ClosureImpactGroup => ({
  groupKey: "2026-12-24:closed",
  date: "2026-12-24",
  kind: "closed",
  covers: 52,
  depositsHeld: 3,
  reservations: Array.from({ length: 14 }, (_, i) => ({
    id: `r${i}`,
    startTime: "2026-12-24T17:30:00Z",
    endTime: "2026-12-24T19:00:00Z",
    partySize: 4,
    guestName: "Rivera",
    deposit: null,
    runsIntoClosure: false,
  })),
  ...patch,
});

describe("buildCloseBlock", () => {
  it("closes the whole venue on one date with no window", () => {
    expect(buildCloseBlock(form(), "rule-1", TODAY)).toMatchObject({
      id: "rule-1",
      targetKind: "venue",
      startsOn: "2026-12-24",
      endsOn: "2026-12-24",
      window: null,
    });
  });

  it("closes tonight as today", () => {
    expect(buildCloseBlock(form({ when: { kind: "tonight" } }), "r", TODAY)).toMatchObject({
      startsOn: TODAY,
      endsOn: TODAY,
    });
  });

  it("leaves an until-I-reopen closure open-ended", () => {
    const blk = buildCloseBlock(form({ when: { kind: "until-reopen", from: TODAY } }), "r", TODAY);
    expect(blk).toMatchObject({ startsOn: TODAY, endsOn: null });
  });

  it("turns a start time into a window running to the end of the service day", () => {
    const blk = buildCloseBlock(form({ fromMinute: 22 * 60 }), "r", TODAY);
    expect(blk).toMatchObject({ window: { version: 1, from: 1320, to: 2880 } });
  });

  it("targets one service, or the chosen booking channels", () => {
    expect(
      buildCloseBlock(form({ what: { kind: "service", serviceId: "svc" } }), "r", TODAY)
    ).toMatchObject({ targetKind: "service", venueServiceId: "svc" });
    const booking = buildCloseBlock(
      form({ what: { kind: "booking", types: ["online"] } }),
      "r",
      TODAY
    );
    expect(booking).toMatchObject({ targetKind: "channel", channels: ["online"] });
  });

  it("repeats on weekdays across a range", () => {
    const blk = buildCloseBlock(
      form({ when: { kind: "repeats", weekdays: [1], from: "2027-01-01", to: "2027-03-31" } }),
      "r",
      TODAY
    );
    expect(blk).toMatchObject({
      startsOn: "2027-01-01",
      endsOn: "2027-03-31",
      repeatWeekdays: [1],
    });
  });

  it("carries trimmed messages and omits empty ones", () => {
    const blk = buildCloseBlock(form({ staffNote: " Gomez ", guestMessage: "" }), "r", TODAY);
    expect(blk).toMatchObject({ staffNote: "Gomez" });
    expect(blk?.guestMessage).toBeUndefined();
  });

  it("is null until the form is complete", () => {
    expect(buildCloseBlock(form({ when: { kind: "date", date: "" } }), "r", TODAY)).toBeNull();
    expect(buildCloseBlock(form({ what: { kind: "booking", types: [] } }), "r", TODAY)).toBeNull();
    expect(
      buildCloseBlock(form({ what: { kind: "service", serviceId: "" } }), "r", TODAY)
    ).toBeNull();
    expect(
      buildCloseBlock(
        form({ when: { kind: "range", from: "2026-12-24", to: "2026-12-20" } }),
        "r",
        TODAY
      )
    ).toBeNull();
  });
});

describe("validateClose", () => {
  it("names the first problem field", () => {
    expect(validateClose(form({ what: { kind: "booking", types: [] } }), TODAY)).toBe("what");
    expect(validateClose(form({ when: { kind: "date", date: "" } }), TODAY)).toBe("when");
    expect(validateClose(form({ guestMessage: "x".repeat(201) }), TODAY)).toBe("guestMessage");
    expect(validateClose(form(), TODAY)).toBeNull();
  });
});

describe("closeWhenId: where a failed Next sends focus (#7979)", () => {
  const repeats = (from: string, to: string) => ({
    kind: "repeats" as const,
    from,
    to,
    weekdays: [],
  });

  it.each([
    ["no start date", repeats("", "2026-11-10")],
    ["no dates at all", repeats("", "")],
    ["no end date", repeats("2026-11-10", "")],
    ["dates out of order", repeats("2026-11-10", "2026-11-09")],
    ["a single date", { kind: "date" as const, date: "" }],
  ])("%s: the dates", (_name, when) => {
    expect(closeWhenId(when, false)).toBe("close-field-when");
    expect(closeWhenId(when, true)).toBeUndefined();
  });

  it("a repeat whose dates are in order: its days", () => {
    const when = repeats("2026-11-09", "2026-11-10");
    expect(closeWhenId(when, true)).toBe("close-field-when");
    expect(closeWhenId(when, false)).toBeUndefined();
  });
});

describe("decisions", () => {
  const key = "2026-12-24:closed";

  it("offers move only for a shortened group", () => {
    expect(actionsFor("closed")).toEqual(["cancel", "keep_notify", "keep_silent"]);
    expect(actionsFor("shortened")).toEqual(["cancel", "move", "keep_notify", "keep_silent"]);
  });

  it("needs a choice per group, and the box for keeping silent", () => {
    const groups = [group()];
    expect(decisionsReady(groups, {})).toBe(false);
    expect(decisionsReady(groups, { [key]: { action: "cancel", acknowledged: false } })).toBe(true);
    expect(decisionsReady(groups, { [key]: { action: "keep_silent", acknowledged: false } })).toBe(
      false
    );
    expect(decisionsReady(groups, { [key]: { action: "keep_silent", acknowledged: true } })).toBe(
      true
    );
  });

  it("does not take a move for a group with a booking that has no open time", () => {
    const stuck = group({
      groupKey: "2026-12-24:shortened",
      kind: "shortened",
      reservations: [
        { ...group().reservations[0]!, id: "ok", proposedStart: "2026-12-25T02:00:00.000Z" },
        { ...group().reservations[0]!, id: "stuck", proposedStart: null },
      ],
    });
    expect(unmovable(stuck).map((r) => r.id)).toEqual(["stuck"]);
    expect(
      decisionsReady([stuck], { [stuck.groupKey]: { action: "move", acknowledged: false } })
    ).toBe(false);
    expect(
      decisionsReady([stuck], { [stuck.groupKey]: { action: "cancel", acknowledged: false } })
    ).toBe(true);
    const unknown = group({
      groupKey: stuck.groupKey,
      kind: "shortened",
      reservations: [{ ...group().reservations[0]!, id: "x" }],
    });
    expect(unmovable(unknown)).toEqual([]);
  });

  it("drops the choice of every group holding a booking that could not be moved", () => {
    const a = group();
    const b = group({
      groupKey: "2026-12-25:closed",
      date: "2026-12-25",
      reservations: [{ ...group().reservations[0]!, id: "other" }],
    });
    const choices = {
      [a.groupKey]: { action: "move", acknowledged: false },
      [b.groupKey]: { action: "cancel", acknowledged: false },
    } as const;
    const ids = [a.reservations[0]!.id];
    expect(Object.keys(withoutChoicesFor([a, b], choices, ids))).toEqual([b.groupKey]);
  });

  it("sends the acknowledgement only with keep_silent, and the bookings each choice was made on", () => {
    const ids = group().reservations.map((r) => r.id);
    const groups = [group(), group({ groupKey: "2026-12-25:closed", date: "2026-12-25" })];
    expect(
      toDecisions(groups, {
        [key]: { action: "cancel", acknowledged: true },
        "2026-12-25:closed": { action: "keep_silent", acknowledged: true },
      })
    ).toEqual([
      { groupKey: key, action: "cancel", reservationIds: ids },
      {
        groupKey: "2026-12-25:closed",
        action: "keep_silent",
        acknowledged: true,
        reservationIds: ids,
      },
    ]);
  });

  it("counts bookings per chosen outcome", () => {
    const second = group({
      groupKey: "2026-12-25:closed",
      date: "2026-12-25",
      reservations: group().reservations.slice(0, 9),
    });
    expect(
      outcomeCounts([group(), second], {
        [key]: { action: "cancel", acknowledged: false },
        "2026-12-25:closed": { action: "keep_notify", acknowledged: false },
      })
    ).toEqual({ cancel: 14, move: 0, keep_notify: 9, keep_silent: 0 });
  });
});

describe("isUrgent", () => {
  it("is urgent when the closure starts within 6 hours", () => {
    expect(isUrgent({ startsOn: TODAY, fromMinute: null }, TODAY, 20 * 60)).toBe(true);
    expect(isUrgent({ startsOn: TODAY, fromMinute: 23 * 60 }, TODAY, 18 * 60)).toBe(true);
    expect(isUrgent({ startsOn: TODAY, fromMinute: 23 * 60 }, TODAY, 12 * 60)).toBe(false);
    expect(isUrgent({ startsOn: "2026-12-24", fromMinute: null }, TODAY, 12 * 60)).toBe(false);
  });

  it("is never urgent for a closure two or more days out, however late it is", () => {
    for (const nowMinute of [18 * 60, 20 * 60, 23 * 60 + 59]) {
      expect(isUrgent({ startsOn: "2026-12-03", fromMinute: null }, TODAY, nowMinute)).toBe(false);
      expect(isUrgent({ startsOn: "2026-12-24", fromMinute: null }, TODAY, nowMinute)).toBe(false);
    }
  });

  describe("a repeating closure that started in the past", () => {
    const tuesdays = { startsOn: "2026-10-06", fromMinute: 20 * 60, repeatWeekdays: [2] };
    const sundays = { startsOn: "2026-10-04", fromMinute: null, repeatWeekdays: [0] };

    it("is urgent when its next occurrence is tonight", () => {
      expect(isUrgent(tuesdays, TODAY, 18 * 60)).toBe(true);
    });

    it("is not urgent when its next occurrence is days away", () => {
      expect(isUrgent(sundays, TODAY, 20 * 60)).toBe(false);
    });
  });

  it("is not urgent when the range ended before today", () => {
    expect(
      isUrgent({ startsOn: "2026-11-01", endsOn: "2026-11-05", fromMinute: null }, TODAY, 20 * 60)
    ).toBe(false);
  });

  it("measures a closure tomorrow from tonight", () => {
    expect(isUrgent({ startsOn: "2026-12-02", fromMinute: null }, TODAY, 20 * 60)).toBe(true);
    expect(isUrgent({ startsOn: "2026-12-02", fromMinute: 60 }, TODAY, 20 * 60)).toBe(true);
    expect(isUrgent({ startsOn: "2026-12-02", fromMinute: 12 * 60 }, TODAY, 20 * 60)).toBe(false);
  });
});

describe("settleStartMinute (#8032)", () => {
  const MONDAY = "2026-12-21";
  const config = (closesAt: number) => {
    const base = fixtureConfigV2({ weekdays: [5] });
    return {
      ...base,
      weeklyScheduleServices: base.weeklyScheduleServices.map((s) => ({ ...s, closesAt })),
    };
  };
  const monday = form({ when: { kind: "date", date: MONDAY }, fromMinute: 60 });
  const toRange = (to: string): CloseForm => ({
    ...monday,
    when: { kind: "range", from: MONDAY, to },
  });
  const settled = (next: CloseForm, closesAt = 1560) =>
    settleStartMinute(monday, next, config(closesAt), TZ, TODAY);

  it("drops a time before opening once a covered day runs past midnight", () => {
    expect(settled(toRange("2026-12-27")).fromMinute).toBeNull();
  });

  it("keeps it when no covered day runs past midnight", () => {
    expect(settled(toRange("2026-12-27"), 1380).fromMinute).toBe(60);
    expect(settled(toRange("2026-12-22")).fromMinute).toBe(60);
  });

  it("keeps a time after midnight, which means what it says on the late day", () => {
    const next = { ...toRange("2026-12-27"), fromMinute: 1500 };
    expect(settled(next).fromMinute).toBe(1500);
  });

  it("waits for When to be complete", () => {
    expect(settled(toRange("")).fromMinute).toBe(60);
  });

  it("leaves a time alone when When did not change", () => {
    const friday = form({ when: { kind: "date", date: "2026-12-25" }, fromMinute: 60 });
    const next = { ...friday, staffNote: "note" };
    expect(settleStartMinute(friday, next, config(1560), TZ, TODAY).fromMinute).toBe(60);
  });
});

describe("a repeat with no date in its range (#8032)", () => {
  const noFriday = form({
    when: { kind: "repeats", weekdays: [5], from: "2026-12-21", to: "2026-12-22" },
  });

  it("blocks Next and builds no block, because it would close nothing", () => {
    expect(validateClose(noFriday, TODAY)).toBe("when");
    expect(buildCloseBlock(noFriday, "id", TODAY)).toBeNull();
  });
});

describe("shownOnlinePause, for a pause waiting for its time (#8032)", () => {
  const FRIDAY = "2026-11-06";
  const SATURDAY = "2026-11-07";
  const pause = (
    id: string,
    window: AvailabilityBlock["window"],
    extra: Record<string, unknown> = {}
  ) =>
    ({
      id,
      targetKind: "channel",
      channels: ["online"],
      startsOn: FRIDAY,
      endsOn: null,
      repeatWeekdays: [],
      excludedDates: [],
      window,
      source: "manual",
      ...extra,
    }) as AvailabilityBlock;
  const fromSix = pause("six", { version: 1, from: 18 * 60, to: 2880 });

  it("still finds it, the morning after and before its first evening", () => {
    const config = fixtureConfigV2({ availabilityBlocks: [fromSix], weekdays: [5] });
    expect(shownOnlinePause(config, TZ, SATURDAY, 10 * 60)?.id).toBe("six");
    expect(shownOnlinePause(config, TZ, FRIDAY, 10 * 60)?.id).toBe("six");
  });

  it("prefers a pause in force over one that is waiting", () => {
    const config = fixtureConfigV2({
      availabilityBlocks: [fromSix, pause("now", null)],
      weekdays: [5],
    });
    expect(shownOnlinePause(config, TZ, SATURDAY, 10 * 60)?.id).toBe("now");
  });

  it("names the earliest of two waiting pauses, whatever their order", () => {
    const fromEight = pause("eight", { version: 1, from: 20 * 60, to: 2880 });
    const config = fixtureConfigV2({ availabilityBlocks: [fromEight, fromSix], weekdays: [5] });
    expect(shownOnlinePause(config, TZ, SATURDAY, 10 * 60)?.id).toBe("six");
  });

  describe("isPauseInForce, from the day's online seatings (#8032)", () => {
    const inForce = (from: number, today: string, minute: number) => {
      const blk = pause("p", { version: 1, from, to: 2880 });
      return isPauseInForce(
        blk,
        fixtureConfigV2({ availabilityBlocks: [blk], weekdays: [5] }),
        TZ,
        today,
        minute
      );
    };

    it("is not in force while seatings before its time remain", () => {
      expect(inForce(18 * 60, FRIDAY, 10 * 60)).toBe(false);
    });

    it("is in force when its time takes every seating of the day", () => {
      expect(inForce(60, FRIDAY, 30)).toBe(true);
      expect(inForce(10 * 60, FRIDAY, 9 * 60)).toBe(true);
    });

    it("is in force once the last seating before its time has gone", () => {
      expect(inForce(18 * 60, FRIDAY, 17 * 60 + 50)).toBe(true);
    });

    it("is not in force on a day with no service, which it takes nothing from", () => {
      expect(inForce(60, SATURDAY, 30)).toBe(false);
    });
  });

  it("ignores repeating pauses and respects source: pause with endsOn", () => {
    const repeating = pause("rep", null, { startsOn: TODAY, repeatWeekdays: [1, 2] });
    const marked = pause("marked", null, {
      startsOn: TODAY,
      endsOn: "2026-12-05",
      source: "pause",
    });
    expect(
      shownOnlinePause(fixtureConfigV2({ availabilityBlocks: [repeating] }), TZ, TODAY, 720)
    ).toBeNull();
    expect(
      shownOnlinePause(fixtureConfigV2({ availabilityBlocks: [marked] }), TZ, TODAY, 720)?.id
    ).toBe("marked");
  });
});

describe("replacedSpecialDate (#7978)", () => {
  const special: DateException[] = [
    {
      id: "sh",
      kind: "different_hours",
      startsOn: "2026-12-25",
      endsOn: "2026-12-25",
      source: "manual",
      services: {
        version: 1,
        services: [
          {
            venueServiceId: "vs-dinner",
            opensAt: 960,
            lastSeatingAt: 1140,
            closesAt: 1200,
            seating: { version: 1, interval: 15 },
            bookingTypes: ["online", "phone"],
          },
        ],
      },
    },
  ];

  it("finds special hours inside a range, not only on its first day", () => {
    expect(replacedSpecialDate(special, { startsOn: "2026-12-20", endsOn: "2026-12-31" })).toBe(
      "2026-12-25"
    );
    expect(
      replacedSpecialDate(special, { startsOn: "2026-12-26", endsOn: "2026-12-31" })
    ).toBeNull();
  });

  it("only counts the weekdays a repeat covers", () => {
    const range = { startsOn: "2026-12-20", endsOn: "2026-12-31" };
    expect(replacedSpecialDate(special, { ...range, repeatWeekdays: [5] })).toBe("2026-12-25");
    expect(replacedSpecialDate(special, { ...range, repeatWeekdays: [1, 2] })).toBeNull();
  });

  it("scans an open-ended closure forward", () => {
    expect(replacedSpecialDate(special, { startsOn: "2026-12-01", endsOn: null })).toBe(
      "2026-12-25"
    );
  });
});

describe("closedDates (#7978)", () => {
  it("lists every date of a range", () => {
    expect(closedDates({ startsOn: "2026-11-02", endsOn: "2026-11-04" })).toEqual([
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
    ]);
  });

  it("lists only a repeat's weekdays, from the first one on or after its start", () => {
    expect(
      closedDates({ startsOn: "2026-11-02", endsOn: "2026-11-14", repeatWeekdays: [5] })
    ).toEqual(["2026-11-06", "2026-11-13"]);
  });

  it("stops after a year when nothing ends it, and is empty when no date qualifies", () => {
    expect(closedDates({ startsOn: "2026-11-02", endsOn: null }).length).toBeLessThan(368);
    expect(
      closedDates({ startsOn: "2026-11-02", endsOn: "2026-11-03", repeatWeekdays: [5] })
    ).toEqual([]);
  });
});

describe("startMinutes (#7978)", () => {
  const FRIDAY = "2026-12-25";
  const late = (closesAt: number) => {
    const base = fixtureConfigV2({ weekdays: [5] });
    return {
      ...base,
      weeklyScheduleServices: base.weeklyScheduleServices.map((s) => ({ ...s, closesAt })),
    };
  };

  it("runs from the first opening to the half hour before the last close", () => {
    const options = startMinutes(fixtureConfigV2({ weekdays: [5] }), TZ, [FRIDAY], null);
    expect(options[0]).toBe(690);
    expect(options.at(-1)).toBe(1350);
    expect(options).toHaveLength(23);
  });

  it("offers the whole day on a date with no hours at all", () => {
    const options = startMinutes(fixtureConfigV2({ weekdays: [5] }), TZ, ["2026-12-21"], null);
    expect(options[0]).toBe(0);
    expect(options.at(-1)).toBe(1410);
  });

  it("continues past midnight to the half hour before a 2:00 AM close", () => {
    const options = startMinutes(late(1560), TZ, [FRIDAY], null);
    expect(options.slice(-5)).toEqual([1410, 1440, 1470, 1500, 1530]);
  });

  it("keeps a start time the form already holds selectable", () => {
    expect(startMinutes(fixtureConfigV2({ weekdays: [5] }), TZ, [FRIDAY], 1500)).toContain(1500);
    expect(startMinutes(fixtureConfigV2({ weekdays: [5] }), TZ, [FRIDAY], 60)).toContain(60);
  });
});

describe("Close on several dates (#7981)", () => {
  const several = (dates: string[], patch: Partial<CloseForm> = {}) =>
    form({ when: { kind: "dates", dates }, ...patch });
  const ids = (date: string) => `id-${date}`;

  it("builds one single-date block per date, in order, sharing what, time and words", () => {
    const blocks = buildCloseBlocks(
      several(["2026-12-24", "2026-12-26"], {
        what: { kind: "service", serviceId: "vs-dinner" },
        fromMinute: 1320,
        staffNote: " Gomez wedding ",
        guestMessage: "Closed for a private event",
      }),
      ids,
      TODAY
    );
    expect(blocks).toEqual(
      ["2026-12-24", "2026-12-26"].map((date) => ({
        id: `id-${date}`,
        targetKind: "service",
        venueServiceId: "vs-dinner",
        startsOn: date,
        endsOn: date,
        repeatWeekdays: [],
        excludedDates: [],
        window: { version: 1, from: 1320, to: 2880 },
        source: "manual",
        staffNote: "Gomez wedding",
        guestMessage: "Closed for a private event",
      }))
    );
  });

  it("builds the one block of any other When, and none while the form is incomplete", () => {
    expect(buildCloseBlocks(form(), () => "r1", TODAY)).toEqual([
      buildCloseBlock(form(), "r1", TODAY),
    ]);
    expect(buildCloseBlocks(several([]), ids, TODAY)).toEqual([]);
  });

  it("is not one block: buildCloseBlock gives none for several dates", () => {
    expect(buildCloseBlock(several(["2026-12-24", "2026-12-25"]), "r", TODAY)).toBeNull();
  });

  it("toggles a date in and out, ascending and without repeats", () => {
    expect(toggleDate(["2026-12-26"], "2026-12-24")).toEqual(["2026-12-24", "2026-12-26"]);
    expect(toggleDate(["2026-12-24", "2026-12-26"], "2026-12-24")).toEqual(["2026-12-26"]);
  });
});

describe("willHaveStepTwo", () => {
  const g = { groupKey: "g" } as ClosureImpactGroup;

  it("is true when bookings are affected or an edit gives dates back", () => {
    expect(willHaveStepTwo([g], undefined)).toBe(true);
    expect(willHaveStepTwo([], { guests: 2 } as never)).toBe(true);
  });

  it("is false when nothing is affected", () => {
    expect(willHaveStepTwo([], undefined)).toBe(false);
  });
});

describe("closeToastText and closeButtonText", () => {
  const locale = "en-US";
  const fmt = {
    formatCalendarDate: (d: string, o: Intl.DateTimeFormatOptions) =>
      formatCalendarDate(d, o, locale),
    formatLocalTime: (hhmm: string) => formatLocalTime(hhmm, locale),
    locale,
  };
  const text = (
    f: CloseForm,
    extra: { outcome?: Partial<ToastOutcome>; name?: string; count?: number; date?: string } = {}
  ) =>
    closeToastText(
      { form: f, date: extra.date ?? "2026-12-24", count: extra.count ?? 1, name: extra.name },
      { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0, ...extra.outcome },
      defaultT,
      fmt
    );

  it("names the whole venue, a service and a section on one date", () => {
    expect(text(form())).toBe("Closed on Thu, Dec 24");
    expect(text(form({ what: { kind: "service", serviceId: "s" } }), { name: "Lunch" })).toBe(
      "Lunch closed on Thu, Dec 24"
    );
    expect(text(form({ what: { kind: "section", sectionId: "s" } }), { name: "Bar" })).toBe(
      "Bar closed on Thu, Dec 24"
    );
  });

  it("keeps Close with the date for the venue with no start time", () => {
    expect(
      closeButtonText({ form: form(), date: "2026-12-24", name: undefined }, defaultT, fmt)
    ).toBe("Close Thu, Dec 24");
  });

  it("reports missing dates in closeIncompleteText", () => {
    expect(closeIncompleteText(form({ when: { kind: "date", date: "" } }), defaultT)).toBe(
      "Choose a date"
    );
    expect(closeIncompleteText(form(), defaultT)).toBeNull();
  });
});
