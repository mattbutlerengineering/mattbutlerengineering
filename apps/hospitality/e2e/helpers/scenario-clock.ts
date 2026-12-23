/**
 * Shared scenario instant and timezone for hospitality visual tests.
 *
 * 17:30 UTC: just before the fixture's 18:00 first seating, so the timeline
 * scrolls its grid to "now" with blocks visible on screen.
 */
export const VISUAL_FIXED_NOW = new Date("2026-06-15T17:30:00Z");
export const VISUAL_TIME_ZONE = "UTC";

export interface ScenarioClock {
  readonly now: Date;
  readonly timeZone: string;
}

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const WALL_TIME = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

function zonedParts(instant: Date, timeZone: string): Record<string, number> {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const out: Record<string, number> = {};
  for (const part of formatter.formatToParts(instant)) {
    if (part.type !== "literal") out[part.type] = Number(part.value);
  }
  return out;
}

function zoneOffsetMs(instant: Date, timeZone: string): number {
  const p = zonedParts(instant, timeZone);
  const asUtc = Date.UTC(
    p.year ?? 0,
    (p.month ?? 1) - 1,
    p.day ?? 1,
    p.hour ?? 0,
    p.minute ?? 0,
    p.second ?? 0,
    instant.getUTCMilliseconds()
  );
  return asUtc - instant.getTime();
}

/** Calendar day (`YYYY-MM-DD`) for `now` (plus `offsetDays` civil days) in `timeZone`. */
export function scenarioDay(now: Date, timeZone: string, offsetDays = 0): string {
  const p = zonedParts(now, timeZone);
  const pad = (n: number) => String(n).padStart(2, "0");
  const baseDay = `${p.year}-${pad(p.month ?? 1)}-${pad(p.day ?? 1)}`;
  if (offsetDays === 0) return baseDay;
  const civil = new Date(`${baseDay}T12:00:00Z`);
  civil.setUTCDate(civil.getUTCDate() + offsetDays);
  return civil.toISOString().slice(0, 10);
}

/**
 * UTC ISO instant for wall-clock `time` (`HH:MM`, `HH:MM:SS`, or `HH:MM:SS.mmm`)
 * on civil `day` (`YYYY-MM-DD`) in IANA `timeZone`, independent of Node's `TZ`.
 */
export function atScenarioTime(time: string, day: string, timeZone: string): string {
  const dMatch = ISO_DAY.exec(day);
  const tMatch = WALL_TIME.exec(time);
  if (!dMatch || !tMatch) {
    throw new Error(`Invalid scenario day "${day}" or wall time "${time}"`);
  }
  const year = Number(dMatch[1]);
  const month = Number(dMatch[2]);
  const date = Number(dMatch[3]);
  const hour = Number(tMatch[1]);
  const minute = Number(tMatch[2]);
  const second = Number(tMatch[3] ?? "0");
  const ms = Number((tMatch[4] ?? "0").padEnd(3, "0"));

  const utcGuess = Date.UTC(year, month - 1, date, hour, minute, second, ms);
  const firstCandidate = utcGuess - zoneOffsetMs(new Date(utcGuess), timeZone);
  // Re-evaluate once in case `utcGuess` and `firstCandidate` straddle a DST boundary.
  const refined = utcGuess - zoneOffsetMs(new Date(firstCandidate), timeZone);
  return new Date(refined).toISOString();
}

/**
 * Re-dates fixture reservation rows onto `day` (default: `now`'s day in `timeZone`),
 * preserving each row's wall-clock start/end time inside `timeZone`.
 */
export function onScenarioDay<T extends { readonly startTime: unknown; readonly endTime: unknown }>(
  rows: readonly T[],
  now: Date,
  timeZone: string,
  day: string = scenarioDay(now, timeZone)
): Array<
  Omit<T, "date" | "startTime" | "endTime"> & { date: string; startTime: string; endTime: string }
> {
  const wallClock = (iso: unknown): string =>
    atScenarioTime(String(iso).slice(11, 23), day, timeZone);
  return rows.map((row) => ({
    ...row,
    date: day,
    startTime: wallClock(row.startTime),
    endTime: wallClock(row.endTime),
  }));
}
