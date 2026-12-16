import type { Page } from "@playwright/test";

/**
 * A fixed mid-month day (a Monday), so a spec that walks into "next month" does not depend on
 * the date CI runs on (#9573). Late in a month the visible range holds no future Tuesday and a
 * typed next-month range falls outside what the pickers offer; on the 15th neither can happen.
 */
export const MID_MONTH_DAY = "2026-06-15";

/**
 * The instant `pinMidMonth` pins the clock to: noon UTC on `MID_MONTH_DAY`. Built with
 * `Date.UTC`, never a bare `"...T12:00:00"` string — that has no offset, so `Date` reads it
 * against `process.env.TZ`, and on a zone far enough ahead of UTC "noon local" falls on the
 * *previous* UTC calendar day, detaching the pinned instant from `dayOfNextMonth`'s UTC-only
 * math. This was the original theory behind #12433's flake, but CI's runner is already UTC
 * (`playwright.config.ts` now pins `timezoneId: "UTC"` too, belt-and-suspenders), so the old
 * string-based pin was already byte-identical to this one there and can't have caused that
 * flake. Kept anyway — it is correct and zone-independent, useful for a local run on a non-UTC
 * machine — but the actual #12433 root cause was a read-before-settle race in
 * availability-hub.spec.ts's "closing one date is at most 5 steps" test (see its fix there).
 */
export function midMonthInstant(): Date {
  const [year, month, day] = MID_MONTH_DAY.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
}

/** Pins the page's clock to noon UTC on `MID_MONTH_DAY`; call it before the navigation under test. */
export async function pinMidMonth(page: Page): Promise<void> {
  await page.clock.setFixedTime(midMonthInstant());
}

/** A day of the month after `MID_MONTH_DAY`'s, as `YYYY-MM-DD`: one "Next" away on the calendar. */
export function dayOfNextMonth(day: number): string {
  const [year, month] = MID_MONTH_DAY.split("-").map(Number) as [number, number];
  const next = new Date(Date.UTC(year, month, day));
  const mm = String(next.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(next.getUTCDate()).padStart(2, "0");
  return `${next.getUTCFullYear()}-${mm}-${dd}`;
}
