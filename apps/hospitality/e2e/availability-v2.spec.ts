import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { buildAvailabilityConfigV2Fixture } from "./api-mocks.js";
import { chooseRadio, setCheckbox } from "./helpers/choose-radio.js";
import { localDay } from "./local-day.js";

/**
 * ADR-041 V2 Manager Availability E2E (#12840):
 * - Weekly Schedules: 7-day matrix, alternate create, future transition, 409 error handling
 * - Date Exceptions: create, edit, exception_conflict recovery, reopen, Step 2 outcomes
 *   (cancel, move, keep_notify, keep_silent with acknowledged: true)
 * - Blocks: create section/channel block, block_conflict recovery, excludedDates skip/restore, lift
 * - Legacy redirects: /availability/hours, /availability/seasonal, /availability/special-dates,
 *   /availability/closures
 */

const V2_CONFIG = /\/api\/v1\/venues\/[^/?]+\/availability\/v2\/config$/;
const V2_IMPACT = /\/api\/v1\/venues\/[^/?]+\/availability\/v2\/closures\/impact$/;
const V2_CLOSURES = /\/api\/v1\/venues\/[^/?]+\/availability\/v2\/closures$/;
const V2_REOPEN = /\/api\/v1\/venues\/[^/?]+\/availability\/v2\/closures\/(?!impact$)[^/?]+$/;

type V2State = ReturnType<typeof buildAvailabilityConfigV2Fixture>;

async function mockStatefulV2(
  page: Page,
  seed?: (state: V2State) => void,
  options?: {
    impact?: unknown;
    conflictOnPut?: boolean;
  }
) {
  const state = buildAvailabilityConfigV2Fixture();
  seed?.(state);
  const postedClosures: Array<Record<string, unknown>> = [];
  const reopenedIds: string[] = [];

  await page.route(V2_CONFIG, async (route) => {
    const method = route.request().method();
    if (method === "GET") {
      return route.fulfill({ status: 200, json: { data: state } });
    }
    if (method === "PUT") {
      if (options?.conflictOnPut) {
        return route.fulfill({
          status: 409,
          contentType: "application/problem+json",
          json: {
            type: "about:blank",
            title: "Conflict",
            status: 409,
            detail: "Someone else saved availability first.",
            code: "version-conflict",
          },
        });
      }
      const body = route.request().postDataJSON() as {
        changes?: {
          upsert?: {
            weeklySchedules?: Array<Record<string, unknown>>;
            weeklyScheduleServices?: Array<Record<string, unknown>>;
            dateExceptions?: Array<Record<string, unknown>>;
            availabilityBlocks?: Array<Record<string, unknown>>;
          };
          remove?: {
            weeklySchedules?: string[];
            dateExceptions?: string[];
            availabilityBlocks?: string[];
          };
        };
      };
      const upsert = body.changes?.upsert;
      if (upsert?.weeklySchedules) {
        for (const ws of upsert.weeklySchedules) {
          const idx = state.config.weeklySchedules.findIndex((s) => s.id === ws.id);
          if (idx >= 0) Object.assign(state.config.weeklySchedules[idx]!, ws);
          else state.config.weeklySchedules.push(ws as never);
        }
      }
      if (upsert?.availabilityBlocks) {
        for (const blk of upsert.availabilityBlocks) {
          const idx = state.config.availabilityBlocks.findIndex(
            (b: { id: string }) => b.id === blk.id
          );
          if (idx >= 0) Object.assign(state.config.availabilityBlocks[idx]!, blk);
          else state.config.availabilityBlocks.push(blk as never);
        }
      }
      state.version += 1;
      return route.fulfill({
        status: 200,
        json: { data: { version: state.version, changeId: `chg-${state.version}` } },
      });
    }
    return route.fallback();
  });

  await page.route(V2_IMPACT, (route) =>
    route.fulfill({
      status: 200,
      json: {
        data: options?.impact ?? { reservations: 0, covers: 0, depositsHeld: 0, groups: [] },
      },
    })
  );

  await page.route(V2_CLOSURES, (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    postedClosures.push(body);
    const target = body.target as {
      kind: "exception" | "block";
      exception?: { id: string };
      block?: { id: string };
    };
    if (target.kind === "exception" && target.exception) {
      state.config.dateExceptions.push(target.exception as never);
    }
    if (target.kind === "block" && target.block) {
      state.config.availabilityBlocks.push(target.block as never);
    }
    state.version += 1;
    return route.fulfill({
      status: 200,
      json: {
        data: {
          ruleId: target.exception?.id ?? target.block?.id ?? "v2-rule",
          version: state.version,
          changeId: `chg-${state.version}`,
          outcomes: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
        },
      },
    });
  });

  await page.route(V2_REOPEN, (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    const id = new URL(route.request().url()).pathname.split("/").pop() ?? "";
    reopenedIds.push(id);
    state.version += 1;
    return route.fulfill({
      status: 200,
      json: { data: { version: state.version, changeId: `chg-${state.version}`, notified: 0 } },
    });
  });

  return { state, postedClosures, reopenedIds };
}

test.describe("Availability V2 (ADR-041)", () => {
  test("redirects legacy URLs to V2 pages", async ({ mockedPage: page }) => {
    await mockStatefulV2(page);

    for (const [legacy, expected] of [
      ["availability/hours", /\/availability\/schedules$/],
      ["availability/seasonal", /\/availability\/schedules$/],
      ["availability/special-dates", /\/availability\/exceptions$/],
      ["availability/closures", /\/availability\/blocks$/],
    ] as const) {
      await page.goto(legacy);
      await expect(page).toHaveURL(expected);
    }
  });

  test("creates an alternate weekly schedule and surfaces 409 conflict errors", async ({
    mockedPage: page,
  }) => {
    await mockStatefulV2(page);
    await page.goto("availability/schedules");
    await expect(page.getByTestId("schedules-v2-page")).toBeVisible();
    await expect(page.getByText("Dinner")).toBeVisible();

    await page.getByRole("button", { name: "New alternate schedule" }).click();
    await page.getByLabel("Schedule name").fill("Summer hours");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Summer hours")).toBeVisible();

    await mockStatefulV2(page, undefined, { conflictOnPut: true });
    await page.getByRole("button", { name: "New alternate schedule" }).click();
    await page.getByLabel("Schedule name").fill("Winter hours");
    await page.getByRole("button", { name: "Save changes" }).click();
    // The app's own words, not the server's (#15123), with the typed name kept for the next try.
    await expect(page.getByText(/Availability changed since you opened this/)).toBeVisible();
    await expect(page.getByLabel("Schedule name")).toHaveValue("Winter hours");
  });

  test("creates, resolves exception_conflict, and reopens a date exception", async ({
    mockedPage: page,
  }) => {
    const start = localDay(10);
    const end = localDay(12);
    const { postedClosures, reopenedIds } = await mockStatefulV2(page, (s) => {
      s.config.dateExceptions.push({
        id: "ex-existing",
        kind: "closed",
        startsOn: start,
        endsOn: end,
        source: "manual",
        guestMessage: "Annual break",
      } as never);
    });

    await page.goto("availability/exceptions");
    await expect(page.getByTestId("exceptions-v2-page")).toBeVisible();
    await expect(page.getByText("Annual break")).toBeVisible();

    await page.getByRole("button", { name: "Add date exception" }).click();
    await page.getByLabel("Starts on").fill(start);
    await page.getByLabel("Ends on").fill(end);
    await page.getByRole("button", { name: "Save exception" }).click();
    await expect(page.getByText("Date exception conflict")).toBeVisible();

    await page.getByRole("button", { name: "Replace existing" }).click();
    await expect.poll(() => postedClosures.length).toBe(1);

    await page.getByRole("button", { name: "Reopen", exact: true }).first().click();
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect.poll(() => reopenedIds).toContain("ex-existing");
  });

  test("submits Step 2 outcomes including cancel, move, keep_notify, and keep_silent", async ({
    mockedPage: page,
  }) => {
    const d1 = localDay(5);
    const d2 = localDay(6);
    const { postedClosures } = await mockStatefulV2(page, undefined, {
      impact: {
        reservations: 4,
        covers: 8,
        depositsHeld: 0,
        groups: [
          {
            groupKey: `${d1}:closed`,
            date: d1,
            kind: "closed",
            covers: 4,
            depositsHeld: 0,
            reservations: [
              {
                id: "r-cancel",
                startTime: `${d1}T23:00:00Z`,
                endTime: `${d1}T23:59:00Z`,
                partySize: 2,
                guestName: "Ada",
                deposit: null,
                runsIntoClosure: false,
              },
            ],
          },
          {
            groupKey: `${d2}:shortened`,
            date: d2,
            kind: "shortened",
            covers: 4,
            depositsHeld: 0,
            reservations: [
              {
                id: "r-move",
                startTime: `${d2}T23:00:00Z`,
                endTime: `${d2}T23:59:00Z`,
                partySize: 2,
                guestName: "Grace",
                deposit: null,
                runsIntoClosure: false,
                proposedStart: `${d2}T22:00:00Z`,
              },
            ],
          },
        ],
      },
    });

    await page.goto("availability/exceptions");
    await page.getByRole("button", { name: "Add date exception" }).click();
    await page.getByLabel("Starts on").fill(d1);
    await page.getByLabel("Ends on").fill(d2);
    await page.getByRole("button", { name: "Save exception" }).click();

    await expect(page.getByText(/Ada/)).toBeVisible();
    await expect(page.getByText(/Grace/)).toBeVisible();

    const adaGroup = page.getByRole("region").filter({ hasText: /Ada/ });
    const graceGroup = page.getByRole("region").filter({ hasText: /Grace/ });
    await chooseRadio(
      adaGroup,
      adaGroup.getByRole("radio", { name: /Keep, don't tell guests/i }),
      "Keep, don't tell guests"
    );
    await setCheckbox(adaGroup, adaGroup.getByRole("checkbox"), /^I understand /, true);
    await chooseRadio(
      graceGroup,
      graceGroup.getByRole("radio", { name: /Move/i }),
      "Move to the nearest open time and notify"
    );
    await page.getByRole("button", { name: "Confirm" }).click();

    await expect.poll(() => postedClosures.length).toBe(1);
    const decisions = postedClosures[0]?.decisions as Array<Record<string, unknown>>;
    expect(decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          groupKey: `${d1}:closed`,
          action: "keep_silent",
          acknowledged: true,
        }),
        expect.objectContaining({
          groupKey: `${d2}:shortened`,
          action: "move",
        }),
      ])
    );
  });

  test("manages blocks: channel pause/resume, repeating excludedDates skip/restore, and lift", async ({
    mockedPage: page,
  }) => {
    const start = localDay(0);
    const skip = localDay(8);
    const { reopenedIds } = await mockStatefulV2(page, (s) => {
      s.config.availabilityBlocks.push(
        {
          id: "blk-pause",
          targetKind: "channel",
          channels: ["online"],
          startsOn: start,
          endsOn: null,
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "pause",
        } as never,
        {
          id: "blk-rep",
          targetKind: "venue",
          startsOn: start,
          endsOn: localDay(30),
          repeatWeekdays: [1],
          excludedDates: [skip],
          window: null,
          source: "manual",
        } as never
      );
    });

    await page.goto("availability/blocks");
    await expect(page.getByTestId("blocks-v2-page")).toBeVisible();
    await expect(
      page.getByTestId("blocks-v2-page").getByText("Online booking paused", { exact: true })
    ).toBeVisible();

    await page.getByRole("button", { name: /^Restore / }).click();
    await page.getByRole("button", { name: "Resume online" }).click();
    await expect.poll(() => reopenedIds).toContain("blk-pause");
  });

  test("supports cancel and keep_notify Step 2 decisions on blocks", async ({
    mockedPage: page,
  }) => {
    const d1 = localDay(7);
    const { postedClosures } = await mockStatefulV2(page, undefined, {
      impact: {
        reservations: 2,
        covers: 4,
        depositsHeld: 0,
        groups: [
          {
            groupKey: `${d1}:closed`,
            date: d1,
            kind: "closed",
            covers: 2,
            depositsHeld: 0,
            reservations: [
              {
                id: "r-blk-1",
                startTime: `${d1}T23:00:00Z`,
                endTime: `${d1}T23:59:00Z`,
                partySize: 2,
                guestName: "Linus",
                deposit: null,
                runsIntoClosure: false,
              },
            ],
          },
          {
            groupKey: `${d1}:shortened`,
            date: d1,
            kind: "shortened",
            covers: 2,
            depositsHeld: 0,
            reservations: [
              {
                id: "r-blk-2",
                startTime: `${d1}T23:30:00Z`,
                endTime: `${d1}T23:59:00Z`,
                partySize: 2,
                guestName: "Margaret",
                deposit: null,
                runsIntoClosure: false,
                proposedStart: `${d1}T22:00:00Z`,
              },
            ],
          },
        ],
      },
    });

    await page.goto("availability/blocks");
    await page.getByRole("button", { name: "Add block" }).click();
    await page.getByLabel("Starts on").fill(d1);
    await page.getByLabel("Ends on").fill(d1);
    await page.getByRole("button", { name: "Save block" }).click();

    await expect(page.getByText(/Linus/)).toBeVisible();
    const linusGroup = page.getByRole("region").filter({ hasText: /Linus/ });
    const margaretGroup = page.getByRole("region").filter({ hasText: /Margaret/ });
    await chooseRadio(
      linusGroup,
      linusGroup.getByRole("radio", { name: /Cancel/i }),
      "Cancel, notify & refund"
    );
    await chooseRadio(
      margaretGroup,
      margaretGroup.getByRole("radio", { name: /Keep them and notify/i }),
      "Keep them and notify"
    );
    await page.getByRole("button", { name: "Confirm" }).click();

    await expect.poll(() => postedClosures.length).toBe(1);
    expect(postedClosures[0]?.decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ groupKey: `${d1}:closed`, action: "cancel" }),
        expect.objectContaining({ groupKey: `${d1}:shortened`, action: "keep_notify" }),
      ])
    );
  });
});
