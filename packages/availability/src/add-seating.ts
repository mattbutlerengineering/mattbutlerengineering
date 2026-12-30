import type { AvailabilityConfigV2, DateExceptionServiceV2, Seating } from "@mbe/types";
import { expandSectionBlocks, type ExpandedAvailabilityBlock } from "./expand-section-blocks.js";
import { resolveDayV2 } from "./resolve-day-v2.js";
import { MINUTES_PER_DAY, type ResolvedService, type ServiceDate } from "./types.js";

const SEATING_TAIL_MINUTES = 60;

const listedMinutes = (opensAt: number, lastSeatingAt: number, seating: Seating): number[] =>
  "interval" in seating
    ? Array.from(
        { length: Math.floor((lastSeatingAt - opensAt) / seating.interval) + 1 },
        (_, k) => opensAt + k * seating.interval
      )
    : [...seating.fixed];

const distanceTo = (s: { opensAt: number; closesAt: number }, minute: number): number =>
  Math.max(s.opensAt - minute, minute - s.closesAt, 0);

/** Every booking rule of a resolved service, so the draft books as the service itself does (#14833). */
function rulesOf(s: ResolvedService): DateExceptionServiceV2["rules"] {
  const { pacing, bufferMinutes, partyRange, durationRules } = s;
  if (!pacing && !bufferMinutes && !partyRange && !durationRules) return undefined;
  return {
    version: 1,
    ...(pacing ? { pacing } : {}),
    ...(bufferMinutes ? { bufferMinutes } : {}),
    ...(partyRange ? { partyRange } : {}),
    ...(durationRules ? { durationRules } : {}),
  };
}

/**
 * `minute` counted from the start of the service day. Searches are stored by clock time, so at a
 * venue open late 12:30 AM is the end of the night (1470), not half an hour into the day (#14865).
 */
function serviceMinute(services: readonly ResolvedService[], minute: number): number {
  const nearest = (m: number) => Math.min(...services.map((s) => distanceTo(s, m)));
  const nextMorning = minute + MINUTES_PER_DAY;
  return nearest(nextMorning) < nearest(minute) ? nextMorning : minute;
}

/**
 * The services of `date` with a seating at clock time `clockMinute` added to the nearest one, ready
 * for a one-date `different_hours` exception; `null` on a day without service. The Home estimate
 * previews these and "Apply this seating" fills them in, so both mean the same hours (#14943).
 */
export function servicesWithSeating(
  config: AvailabilityConfigV2,
  date: ServiceDate,
  clockMinute: number
): {
  services: DateExceptionServiceV2[];
  /** The added seating, in minutes from the start of the service day. */
  minute: number;
} | null {
  const servicesUnder = (availabilityBlocks: ExpandedAvailabilityBlock[]) =>
    resolveDayV2({ timezone: "UTC", config: { ...config, availabilityBlocks } }, date).services;
  const running = new Set(
    servicesUnder(expandSectionBlocks(config.availabilityBlocks, new Map())).map(
      (s) => s.venueServiceId
    )
  );
  // The seating goes to a service that runs, but one closed that day stays in the hours: its
  // closure still applies to them, and lifting it must bring the service back.
  const services = servicesUnder([]);
  const candidates = services.filter((s) => running.has(s.venueServiceId));
  if (candidates.length === 0) return null;
  const minute = serviceMinute(candidates, clockMinute);
  const target = candidates.reduce((best, s) =>
    distanceTo(s, minute) < distanceTo(best, minute) ? s : best
  );
  const withSeating: DateExceptionServiceV2[] = services.map((s) => {
    const rules = rulesOf(s);
    const base: DateExceptionServiceV2 = {
      venueServiceId: s.venueServiceId,
      opensAt: s.opensAt,
      lastSeatingAt: s.lastSeatingAt,
      closesAt: s.closesAt,
      seating: s.seating,
      bookingTypes: s.bookingTypes,
      ...(rules ? { rules } : {}),
    };
    if (s !== target) return base;
    const times = new Set([...listedMinutes(s.opensAt, s.lastSeatingAt, s.seating), minute]);
    return {
      ...base,
      opensAt: Math.min(s.opensAt, minute),
      lastSeatingAt: Math.max(s.lastSeatingAt, minute),
      closesAt: Math.max(s.closesAt, minute + SEATING_TAIL_MINUTES),
      seating: { version: 1, fixed: [...times].sort((a, b) => a - b) },
    };
  });
  return { services: withSeating, minute };
}
