import type { Page } from "@playwright/test";
import { applyChangesV2 } from "@mbe/availability";
import type { AvailabilityConfigV2, AvailabilityConfigV2Changes } from "@mbe/types";
import { loadFixture } from "../api-mocks.js";
import { serveDaysAndPreview } from "./engine-days-mock.js";

const EMPTY_CONFIG: AvailabilityConfigV2 = {
  venueServices: [],
  weeklySchedules: [],
  weeklyScheduleServices: [],
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

/**
 * An empty venue that saves: the config answers "empty" until the PUT lands and then the saved rows.
 * Every later PUT is applied on top of the rows already saved.
 * With `config`, the venue starts with those stored rows instead (a venue that already has a
 * regular week). With `derive`, the calendar's day summaries and the guest preview are answered from the saved
 * week by the engine (`engine-days-mock.ts`); without it the day list stays empty.
 */
export async function mockEmptyVenue(
  page: Page,
  options: { derive?: boolean; config?: AvailabilityConfigV2 } = {}
) {
  let saved: Record<string, unknown> | null = null;
  let version = 3;
  let config: AvailabilityConfigV2 = options.config ?? EMPTY_CONFIG;
  const hasRows = () => saved !== null || options.config !== undefined;
  const appliedConfig = (): AvailabilityConfigV2 => config;

  const venues = JSON.parse(loadFixture("venues-list")) as {
    data: Array<Record<string, unknown>>;
    pagination: Record<string, unknown>;
  };
  const venueId = String(venues.data[0]?.id);

  await page.route("**/api/v1/venues?*", (route) => {
    const [venue] = venues.data;
    const data = [
      {
        ...venue,
        operatingHours: hasRows() ? { monday: { open: "17:00", close: "22:00" } } : null,
      },
    ];
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data, pagination: venues.pagination }),
    });
  });
  // No floor plan yet, so the hours step is the only one the save can complete.
  await page.route("**/api/v1/floor-plans?*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: [],
        pagination: { page: 1, limit: 10, total: 0, totalPages: 0, hasNext: false, hasPrev: false },
      }),
    })
  );
  await page.route(`**/api/v1/venues/${venueId}/availability/v2/config`, (route) => {
    if (route.request().method() === "PUT") {
      saved = route.request().postDataJSON() as Record<string, unknown>;
      const changes = saved.changes as AvailabilityConfigV2Changes;
      const before = config;
      const at = new Date().toISOString();
      config = applyChangesV2(before, changes, at);
      version += 1;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: { version, changeId: "change-1" } }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: hasRows()
          ? {
              config: appliedConfig(),
              version,
              source: "rows",
            }
          : { config: EMPTY_CONFIG, version, source: "empty" },
      }),
    });
  });
  if (options.derive) {
    const timezone = String(venues.data[0]?.ianaTimezone);
    await serveDaysAndPreview(page, `**/api/v1/venues/${venueId}`, timezone, () => ({
      config: appliedConfig(),
      version,
    }));
  } else {
    await page.route(`**/api/v1/venues/${venueId}/availability/days*`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: [] }),
      })
    );
  }
  return { savedBody: () => saved };
}
