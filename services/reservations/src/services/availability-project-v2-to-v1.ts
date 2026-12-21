import {
  addDays,
  encodeWeek,
  intervalStrictlyContains,
  type ServiceDate,
  type ServiceHours,
} from "@mbe/availability";
import type {
  AvailabilityConfig,
  AvailabilityConfigV2,
  DateException,
  DateRule,
  Schedule,
  ScheduleAssignment,
  ScheduleService,
  WeeklyScheduleService,
} from "@mbe/types";

const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
const WHOLE_DAY_END = 2880;

interface DateSpan {
  startsOn: ServiceDate;
  endsOn: ServiceDate | null;
}

function subtractSpanFromList(
  spans: readonly DateSpan[],
  cutStart: ServiceDate,
  cutEnd: ServiceDate | null
): DateSpan[] {
  const out: DateSpan[] = [];
  for (const span of spans) {
    if (cutEnd !== null && cutEnd < span.startsOn) {
      out.push(span);
      continue;
    }
    if (span.endsOn !== null && cutStart > span.endsOn) {
      out.push(span);
      continue;
    }
    if (cutStart > span.startsOn) {
      out.push({ startsOn: span.startsOn, endsOn: addDays(cutStart, -1) });
    }
    if (cutEnd !== null && (span.endsOn === null || cutEnd < span.endsOn)) {
      out.push({ startsOn: addDays(cutEnd, 1), endsOn: span.endsOn });
    }
  }
  return out;
}

function sortBroadestFirst(exceptions: readonly DateException[]): DateException[] {
  const indexed = exceptions.map((exc, idx) => ({ exc, idx }));
  indexed.sort((a, b) => {
    if (intervalStrictlyContains(a.exc, b.exc)) return -1;
    if (intervalStrictlyContains(b.exc, a.exc)) return 1;
    const aOpen = a.exc.endsOn == null ? 0 : 1;
    const bOpen = b.exc.endsOn == null ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;
    if (a.exc.startsOn !== b.exc.startsOn) return a.exc.startsOn < b.exc.startsOn ? -1 : 1;
    return a.idx - b.idx;
  });
  return indexed.map((x) => x.exc);
}

/**
 * Pure reverse projection from V2 folded concepts back to V1 layered tables
 * for rolling-deploy V1 wire compatibility and pre-Stage-7 rollback (ADR-041 §5.4).
 */
export function projectV2ToV1(
  v2: AvailabilityConfigV2,
  options: { newId?: (prefix: string) => string } = {}
): AvailabilityConfig {
  const newId =
    options.newId ??
    (() => {
      const counters = new Map<string, number>();
      return (prefix: string) => {
        const n = (counters.get(prefix) ?? 0) + 1;
        counters.set(prefix, n);
        return `${prefix}_${n}`;
      };
    })();

  const schedules: Schedule[] = v2.weeklySchedules.map((ws) => ({
    id: ws.id,
    name: ws.name,
    kind: ws.isDefault ? "regular" : "alternate",
    isRegular: ws.isDefault,
    archivedAt: ws.archivedAt ?? null,
  }));

  const scheduleServices: ScheduleService[] = [];
  const groupedServices = new Map<string, WeeklyScheduleService[]>();
  for (const row of v2.weeklyScheduleServices) {
    const key = `${row.weeklyScheduleId}:${row.venueServiceId}`;
    const list = groupedServices.get(key);
    if (list) list.push(row);
    else groupedServices.set(key, [row]);
  }

  for (const rows of groupedServices.values()) {
    const first = rows[0]!;
    const days: Array<ServiceHours | null> = Array.from({ length: 7 }, () => null);
    let sharedRules: WeeklyScheduleService["rules"] | undefined;
    for (const row of rows) {
      days[row.weekday] = {
        opensAt: row.opensAt,
        lastSeatingAt: row.lastSeatingAt,
        closesAt: row.closesAt,
        seating: row.seating,
        bookingTypes: [...row.bookingTypes],
      };
      if (!sharedRules && row.rules) sharedRules = row.rules;
    }
    const encoded = encodeWeek([{ venueServiceId: first.venueServiceId, days }], [...ALL_WEEKDAYS]);
    for (const enc of encoded) {
      scheduleServices.push({
        id: newId("ss"),
        scheduleId: first.weeklyScheduleId,
        venueServiceId: enc.venueServiceId,
        opensAt: enc.opensAt,
        lastSeatingAt: enc.lastSeatingAt,
        closesAt: enc.closesAt,
        seating: enc.seating,
        bookingTypes: [...enc.bookingTypes],
        weekdays: [...enc.weekdays],
        dayHours: enc.dayHours,
        ...(sharedRules ? { rules: sharedRules } : {}),
      });
    }
  }

  const assignments: ScheduleAssignment[] = [];
  const defaultSchedule = v2.weeklySchedules.find((s) => s.isDefault && !s.archivedAt);
  if (defaultSchedule) {
    assignments.push({
      id: newId("as"),
      scheduleId: defaultSchedule.id,
      weekdays: [...ALL_WEEKDAYS],
      startsOn: null,
      endsOn: null,
      precedence: 0,
    });
  }

  const dateRules: DateRule[] = [];
  const liveExceptions = sortBroadestFirst(v2.dateExceptions.filter((e) => e.deletedAt == null));

  for (const exc of liveExceptions) {
    let spans: DateSpan[] = [
      {
        startsOn: exc.startsOn,
        endsOn: exc.kind === "use_schedule" ? (exc.endsOn ?? null) : exc.endsOn,
      },
    ];

    if (exc.kind === "closed") {
      for (const inner of liveExceptions) {
        if (inner.id === exc.id || inner.kind === "closed") continue;
        if (intervalStrictlyContains(exc, inner)) {
          spans = subtractSpanFromList(
            spans,
            inner.startsOn,
            inner.kind === "use_schedule" ? (inner.endsOn ?? null) : inner.endsOn
          );
        }
      }
    } else if (exc.kind === "different_hours" && exc.services != null) {
      for (const inner of liveExceptions) {
        if (inner.id === exc.id || inner.kind !== "use_schedule") continue;
        if (intervalStrictlyContains(exc, inner)) {
          spans = subtractSpanFromList(spans, inner.startsOn, inner.endsOn ?? null);
        }
      }
    }

    let usedId = false;
    const nextRuleId = () => {
      if (!usedId) {
        usedId = true;
        return exc.id;
      }
      return newId("dr");
    };

    if (exc.kind === "closed") {
      for (const sp of spans) {
        dateRules.push({
          id: nextRuleId(),
          kind: "closure",
          targetKind: "venue",
          startsOn: sp.startsOn,
          endsOn: sp.endsOn,
          window: null,
          repeat: null,
          guestMessage: exc.guestMessage ?? null,
          staffNote: exc.staffNote ?? null,
        });
      }
      continue;
    }

    if (exc.kind === "use_schedule") {
      for (const sp of spans) {
        dateRules.push({
          id: nextRuleId(),
          kind: "use_schedule",
          targetKind: "venue",
          useScheduleId: exc.scheduleId,
          startsOn: sp.startsOn,
          endsOn: sp.endsOn,
          guestMessage: exc.guestMessage ?? null,
          staffNote: exc.staffNote ?? null,
        });
      }
      continue;
    }

    if (exc.services != null) {
      for (const sp of spans) {
        dateRules.push({
          id: nextRuleId(),
          kind: "special_hours",
          targetKind: "venue",
          startsOn: sp.startsOn,
          endsOn: sp.endsOn,
          payload: {
            version: 1,
            services: exc.services.services.map((s) => ({
              venueServiceId: s.venueServiceId,
              opensAt: s.opensAt,
              lastSeatingAt: s.lastSeatingAt,
              closesAt: s.closesAt,
              seating: s.seating,
              bookingTypes: [...s.bookingTypes],
            })),
          },
          guestMessage: exc.guestMessage ?? null,
          staffNote: exc.staffNote ?? null,
        });
      }
    }

    if (exc.pacingCap != null) {
      dateRules.push({
        id: nextRuleId(),
        kind: "tonight",
        targetKind: "venue",
        startsOn: exc.startsOn,
        endsOn: exc.startsOn,
        payload: { version: 1, pacing: { covers: exc.pacingCap } },
        expiresAt: exc.expiresAt ?? null,
        guestMessage: exc.guestMessage ?? null,
        staffNote: exc.staffNote ?? null,
      });
    }
  }

  const joinMap = new Map<string, string[]>();
  for (const jt of v2.availabilityBlockTables) {
    const list = joinMap.get(jt.blockId) ?? [];
    list.push(jt.tableId);
    joinMap.set(jt.blockId, list);
  }

  const liveBlocks = v2.availabilityBlocks.filter((b) => b.deletedAt == null);
  for (const blk of liveBlocks) {
    const tableIds =
      blk.targetKind === "table"
        ? [...new Set([...blk.tableIds, ...(joinMap.get(blk.id) ?? [])])]
        : [];

    if (blk.source === "tonight") {
      const stopBand = blk.window
        ? { from: blk.window.from, to: blk.window.to }
        : { from: 0, to: WHOLE_DAY_END };

      if (blk.targetKind === "venue") {
        dateRules.push({
          id: blk.id,
          kind: "tonight",
          targetKind: "venue",
          startsOn: blk.startsOn,
          endsOn: blk.startsOn,
          payload: { version: 1, stop: stopBand },
          expiresAt: blk.expiresAt ?? null,
          guestMessage: blk.guestMessage ?? null,
          staffNote: blk.staffNote ?? null,
        });
      } else if (blk.targetKind === "service") {
        if (blk.window && blk.window.to >= WHOLE_DAY_END && blk.window.from > 0) {
          dateRules.push({
            id: blk.id,
            kind: "tonight",
            targetKind: "service",
            venueServiceId: blk.venueServiceId,
            startsOn: blk.startsOn,
            endsOn: blk.startsOn,
            payload: { version: 1, closeAt: blk.window.from },
            expiresAt: blk.expiresAt ?? null,
            guestMessage: blk.guestMessage ?? null,
            staffNote: blk.staffNote ?? null,
          });
        } else {
          dateRules.push({
            id: blk.id,
            kind: "closure",
            targetKind: "service",
            venueServiceId: blk.venueServiceId,
            startsOn: blk.startsOn,
            endsOn: blk.startsOn,
            window: blk.window ? { version: 1, from: blk.window.from, to: blk.window.to } : null,
            guestMessage: blk.guestMessage ?? null,
            staffNote: blk.staffNote ?? null,
          });
        }
      } else if (blk.targetKind === "channel") {
        dateRules.push({
          id: blk.id,
          kind: "tonight",
          targetKind: "booking",
          bookingTypes: [...blk.channels],
          startsOn: blk.startsOn,
          endsOn: blk.startsOn,
          payload: { version: 1, stop: stopBand },
          expiresAt: blk.expiresAt ?? null,
          guestMessage: blk.guestMessage ?? null,
          staffNote: blk.staffNote ?? null,
        });
      } else if (blk.targetKind === "section") {
        dateRules.push({
          id: blk.id,
          kind: "tonight",
          targetKind: "tables",
          sectionId: blk.sectionId,
          startsOn: blk.startsOn,
          endsOn: blk.startsOn,
          payload: { version: 1, stop: stopBand },
          expiresAt: blk.expiresAt ?? null,
          guestMessage: blk.guestMessage ?? null,
          staffNote: blk.staffNote ?? null,
        });
      } else {
        dateRules.push({
          id: blk.id,
          kind: "tonight",
          targetKind: "tables",
          tableIds,
          startsOn: blk.startsOn,
          endsOn: blk.startsOn,
          payload: { version: 1, stop: stopBand },
          expiresAt: blk.expiresAt ?? null,
          guestMessage: blk.guestMessage ?? null,
          staffNote: blk.staffNote ?? null,
        });
      }
      continue;
    }

    const repeat =
      blk.repeatWeekdays.length > 0
        ? { version: 1 as const, weekdays: [...blk.repeatWeekdays] }
        : null;
    const window = blk.window
      ? { version: 1 as const, from: blk.window.from, to: blk.window.to }
      : null;

    const baseClosure = {
      id: blk.id,
      kind: "closure" as const,
      startsOn: blk.startsOn,
      endsOn: blk.endsOn ?? null,
      repeat,
      window,
      guestMessage: blk.guestMessage ?? null,
      staffNote: blk.staffNote ?? null,
    };

    if (blk.targetKind === "venue") {
      dateRules.push({ ...baseClosure, targetKind: "venue" });
    } else if (blk.targetKind === "service") {
      dateRules.push({ ...baseClosure, targetKind: "service", venueServiceId: blk.venueServiceId });
    } else if (blk.targetKind === "channel") {
      dateRules.push({
        ...baseClosure,
        targetKind: "booking",
        bookingTypes: [...blk.channels],
        ...(blk.source === "pause" ? { origin: "pause" as const } : {}),
      });
    } else if (blk.targetKind === "section") {
      dateRules.push({ ...baseClosure, targetKind: "tables", sectionId: blk.sectionId });
    } else {
      dateRules.push({ ...baseClosure, targetKind: "tables", tableIds });
    }

    for (const exDate of blk.excludedDates) {
      dateRules.push({
        id: newId("dr-skip"),
        kind: "skip",
        targetKind: "venue",
        startsOn: exDate,
        endsOn: exDate,
        seriesId: blk.id,
      });
    }
  }

  return {
    venueServices: v2.venueServices,
    schedules,
    scheduleServices,
    assignments,
    dateRules,
  };
}
