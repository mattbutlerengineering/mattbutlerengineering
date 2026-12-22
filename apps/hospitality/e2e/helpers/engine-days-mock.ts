import type { Page } from "@playwright/test";
import {
  addDays,
  applyChangesV2,
  diffDaysV2,
  resolveDayV2,
  type BookingSnapshotV2,
  type ResolvedDayV2,
} from "@mbe/availability";
import {
  PreviewAvailabilityV2BodySchema,
  type AvailabilityConfigV2,
  type AvailabilityDaySummary,
  type PreviewResult,
} from "@mbe/types";

/**
 * `GET …/availability/days` and `POST …/availability/v2/preview` for a venue whose config the test
 * has saved, answered by the same pure engine the reservations service runs (`resolveDayV2`,
 * `diffDaysV2`), so the calendar and the guest preview read the saved week the way production does.
 * The service's own summary and preview builders live behind Prisma and cannot run in a browser
 * test; `summarize` below mirrors `summarizeDay` in `availability-config-checks.ts`.
 */

const WHOLE_DAY_MINUTES = 2880;
const PREVIEW_WINDOW_DAYS = 30;

function isDayClosed(day: ResolvedDayV2): boolean {
  const closedAllDay = day.closures.some(
    (c) => c.targetKind === "venue" && c.from <= 0 && c.to >= WHOLE_DAY_MINUTES
  );
  return closedAllDay || day.services.length === 0;
}

function dayLabel(config: AvailabilityConfigV2, day: ResolvedDayV2): string {
  if (isDayClosed(day)) return "Closed";
  if (day.explanation.some((l) => l.kind === "date_exception")) return "Special hours";
  return config.weeklySchedules.find((s) => s.id === day.scheduleId)?.name ?? "Open";
}

function summarize(config: AvailabilityConfigV2, day: ResolvedDayV2): AvailabilityDaySummary {
  const names = new Map(config.venueServices.map((s) => [s.id, s.name]));
  return {
    serviceDate: day.serviceDate,
    label: dayLabel(config, day),
    scheduleId: day.scheduleId,
    serviceCount: day.services.length,
    closures: [],
    bookingOpen: day.bookingOpen,
    services: isDayClosed(day)
      ? []
      : day.services.map((s) => ({
          venueServiceId: s.venueServiceId,
          name: names.get(s.venueServiceId) ?? s.name,
          opensAt: s.opensAt,
          lastSeatingAt: s.lastSeatingAt,
          closesAt: s.closesAt,
        })),
  };
}

function between(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

const json = (data: unknown) => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify({ data }),
});

export interface SavedConfig {
  config: AvailabilityConfigV2;
  version: number;
}

export async function serveDaysAndPreview(
  page: Page,
  venueBase: string,
  timezone: string,
  current: () => SavedConfig
) {
  await page.route(`${venueBase}/availability/days*`, (route) => {
    const url = new URL(route.request().url());
    const { config } = current();
    const days = between(url.searchParams.get("from")!, url.searchParams.get("to")!).map((date) =>
      summarize(config, resolveDayV2({ timezone, config }, date))
    );
    return route.fulfill(json(days));
  });
  await page.route(`${venueBase}/availability/v2/preview*`, (route) => {
    const body = PreviewAvailabilityV2BodySchema.parse(route.request().postDataJSON());
    const { config, version } = current();
    const now = new Date();
    const after = applyChangesV2(config, body.draft.changes, now.toISOString());
    const structural = (c: AvailabilityConfigV2): BookingSnapshotV2 => ({
      timezone,
      config: c,
      tables: [],
      reservations: [],
      holds: [],
      settings: null,
    });
    const dates = Array.from({ length: PREVIEW_WINDOW_DAYS }, (_, i) => addDays(body.focusDate, i));
    const result: PreviewResult = {
      version,
      days: diffDaysV2(structural(config), structural(after), dates, {
        partySize: body.partySize,
        channel: "online",
        now,
      }),
      focusDay: summarize(after, resolveDayV2({ timezone, config: after }, body.focusDate)),
      stranded: { total: 0, offset: 0, items: [] },
    };
    return route.fulfill(json(result));
  });
}
