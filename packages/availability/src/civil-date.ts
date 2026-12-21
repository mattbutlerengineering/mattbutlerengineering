import { WEEKDAYS, type ServiceDate, type Weekday } from "./types.js";

/**
 * Pure civil-date arithmetic on "YYYY-MM-DD" strings. Every computation goes
 * through `Date.UTC` and `getUTC*`, so the process time zone never leaks in.
 */

const MS_PER_DAY = 86_400_000;
const SAKAMOTO_OFFSETS = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4] as const;
const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function monthLength(y: number, m: number): number {
  return m === 2 && isLeapYear(y) ? 29 : DAYS_IN_MONTH[m]!;
}

const pad2 = (n: number): string => (n < 10 ? `0${n}` : `${n}`);

function formatYmd(y: number, m: number, d: number): ServiceDate {
  const yearStr = y >= 1000 ? `${y}` : String(y).padStart(4, "0");
  return `${yearStr}-${pad2(m)}-${pad2(d)}`;
}

function parseYmd(date: ServiceDate): { y: number; m: number; d: number } {
  const y =
    (date.charCodeAt(0) - 48) * 1000 +
    (date.charCodeAt(1) - 48) * 100 +
    (date.charCodeAt(2) - 48) * 10 +
    (date.charCodeAt(3) - 48);
  const m = (date.charCodeAt(5) - 48) * 10 + (date.charCodeAt(6) - 48);
  const d = (date.charCodeAt(8) - 48) * 10 + (date.charCodeAt(9) - 48);
  return { y, m, d };
}

function toUtcMs(date: ServiceDate): number {
  const { y, m, d } = parseYmd(date);
  return Date.UTC(y, m - 1, d);
}

function fromUtcMs(ms: number): ServiceDate {
  return new Date(ms).toISOString().slice(0, 10);
}

/** `date` shifted by `n` calendar days (negative moves backwards). */
export function addDays(date: ServiceDate, n: number): ServiceDate {
  if (n === 1) {
    let { y, m, d } = parseYmd(date);
    if (m >= 1 && m <= 12 && d >= 1 && d <= monthLength(y, m)) {
      d += 1;
      if (d > monthLength(y, m)) {
        d = 1;
        m += 1;
        if (m > 12) {
          m = 1;
          y += 1;
        }
      }
      return formatYmd(y, m, d);
    }
  } else if (n === -1) {
    let { y, m, d } = parseYmd(date);
    if (m >= 1 && m <= 12 && d >= 1 && d <= monthLength(y, m)) {
      d -= 1;
      if (d < 1) {
        m -= 1;
        if (m < 1) {
          m = 12;
          y -= 1;
        }
        d = monthLength(y, m);
      }
      return formatYmd(y, m, d);
    }
  }
  return fromUtcMs(toUtcMs(date) + n * MS_PER_DAY);
}

/** The weekday named by the date's digits. */
export function weekdayOf(date: ServiceDate): Weekday {
  const sundayFirst = weekdayIndexOf(date);
  // weekdayIndexOf is 0..6, so the index is always in range.
  return WEEKDAYS[(sundayFirst + 6) % 7] as Weekday;
}

/** The stored weekday number of the date: 0 = Sunday … 6 = Saturday. */
export function weekdayIndexOf(date: ServiceDate): number {
  const { y: year, m, d } = parseYmd(date);
  const y = m < 3 ? year - 1 : year;
  return (
    (y +
      Math.floor(y / 4) -
      Math.floor(y / 100) +
      Math.floor(y / 400) +
      SAKAMOTO_OFFSETS[m - 1]! +
      d) %
    7
  );
}
