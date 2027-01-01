/** GitHub search returns at most 1000 results per query. */
export const RANGE_FETCH_LIMIT = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** @param {number} ms */
export const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The range holds more rows than GitHub will return, even one day at a time. */
export class RangeTruncatedError extends Error {}

/**
 * Reads every row dated within [fromDay, toDay] (inclusive YYYY-MM-DD). A
 * range whose row count reaches `limit` is silently truncated by GitHub, so
 * it is split in half and re-read. A single day that still reaches the limit
 * throws: a short count must never be reported as a real one (#10399).
 *
 * @template {{ number: number }} Row
 * @param {(range: string, limit: number) => Row[]} list - reads one
 *   `day..day` range, at most `limit` rows
 * @param {string} fromDay
 * @param {string} toDay
 * @param {number} [limit]
 * @returns {Row[]}
 */
export function fetchDayRange(list, fromDay, toDay, limit = RANGE_FETCH_LIMIT) {
  let rows;
  let unfinished = false;
  try {
    rows = list(`${fromDay}..${toDay}`, limit);
  } catch (err) {
    // #15691: the lister spent its request budget mid-scan, so the window is
    // incomplete; treat it like a full page, never like a short count.
    if (err?.name !== "PaginationBudgetExceededError") throw err;
    unfinished = true;
    rows = [];
  }
  if (!unfinished && rows.length < limit) return rows;

  const fromMs = Date.parse(fromDay);
  const toMs = Date.parse(toDay);
  if (fromMs >= toMs) {
    throw new RangeTruncatedError(
      `fetch truncated: ${fromDay} reached the limit of ${limit} rows or the request budget`
    );
  }
  const midMs = fromMs + Math.floor((toMs - fromMs) / DAY_MS / 2) * DAY_MS;
  const merged = [
    ...fetchDayRange(list, fromDay, isoDay(midMs), limit),
    ...fetchDayRange(list, isoDay(midMs + DAY_MS), toDay, limit),
  ];
  return [...new Map(merged.map((row) => [row.number, row])).values()];
}
