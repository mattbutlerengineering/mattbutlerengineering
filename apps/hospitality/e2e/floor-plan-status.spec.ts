/**
 * Real-time table status colors on the floor plan (#3803, part 5/5).
 *
 * Verifies that a table shape's rendered color updates when its
 * reservation's status transitions — driven via `useSSESync`'s
 * `table-status:changed` event (see `useTableStatuses` in
 * `src/hooks/useSSESync.tsx`), consumed by `FloorPlanCanvas` /
 * `TableShape` (`src/components/floor-plan/`).
 *
 * `TableShape` renders to a Konva `<canvas>`, not the DOM — there is no
 * element to assert a CSS color against. This spec samples the actual
 * rendered pixel near the table's center (offset off the white label text —
 * see `SAMPLE_POINT` below) via `canvas.getContext("2d").getImageData()`
 * instead, and compares it before/after the transition.
 *
 * Architecture limitation (same as `realtime-collaboration.spec.ts`):
 * `page.route()`'s `route.fulfill()` is a one-shot response, so the SSE
 * stream mock can't dynamically push a new event into an already-open
 * connection. This spec instead uses `page.reload()` to establish a fresh
 * connection whose events (set via `mockApi`'s `sse.setEvents`, see
 * `api-mocks.ts`'s `**\/api/v1/events/stream` handler) carries the
 * transition event — the "before" and "after" states are two connections
 * to the same table, not one continuous session.
 *
 * The GET table-statuses resync snapshot (see `mockTableStatuses` below,
 * fetched on every `connected` transition — see `useTableStatuses`) is re-mocked
 * alongside the SSE event for each state so the snapshot and the live
 * delta always agree; leaving them out of sync would race exactly the
 * class of bug #3948 documents.
 */

import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { loadFixture, mockApi } from "./api-mocks.js";

// Mirrors CANVAS_WIDTH in src/components/floor-plan/floor-plan-geometry.ts.
const CANVAS_WIDTH = 800;

// tbl_e2e_001's shapeMetadata position (e2e/fixtures/tables-list.json /
// floor-plans-list.json) — TableShape centers the shape's Konva Group on
// this point regardless of shape/size.
const TABLE_CENTER = { x: 100, y: 100 };

// Sample point deliberately offset from TABLE_CENTER, not the center itself.
// TableShape.tsx draws the table-number and capacity <Text> labels in solid
// white, both horizontally centered on the group's origin (widths 40 and 30,
// so ±20/±15px from center) — sampling dead center reads the anti-aliased
// label glyph, not the fill, which is exactly why the original version of
// this spec always got back opaque white ([255,255,255,255]) regardless of
// status. +24px clears both label boxes while staying well inside the
// square's 60×60 fill (half-width 30, minus stroke/corner-radius margin).
const SAMPLE_POINT = { x: TABLE_CENTER.x + 24, y: TABLE_CENTER.y };

const SSE_TIMEOUT_MS = 5_000; // matches realtime-collaboration.spec.ts's headroom

type Rgba = [number, number, number, number];

async function mockTableStatuses(page: Page, status: "available" | "seated"): Promise<void> {
  await page.route(/\/api\/v1\/venues\/[^/?]+\/table-statuses$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [{ tableId: "tbl_e2e_001", status }] }),
    })
  );
}

/** No bookings tonight, so the first "available" sample cannot read "reserved soon". The page derives
 * that from bookings and the wall clock (#15252); the fixture's bookings are shifted to today, so
 * which colour tbl_e2e_001 showed first depended on the time of day the suite ran (#15271). */
async function mockNoBookings(page: Page): Promise<void> {
  await page.route(/\/api\/v1\/reservations\?/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: [],
        pagination: { page: 1, limit: 25, total: 0, totalPages: 0, hasNext: false, hasPrev: false },
      }),
    })
  );
}

/** Seats tbl_e2e_001 as the server does: the table itself reads OCCUPIED from now on (#15252). */
async function seatTable(page: Page): Promise<void> {
  await page.route(/\/api\/v1\/tables\?/, async (route) => {
    const tables = JSON.parse(loadFixture("tables-list")) as {
      data: Array<{ id: string; status: string }>;
    };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...tables,
        data: tables.data.map((t) => (t.id === "tbl_e2e_001" ? { ...t, status: "OCCUPIED" } : t)),
      }),
    });
  });
}

/** Reads the rendered pixel at SAMPLE_POINT from the Konva scene canvas.
 * Skips Konva's off-screen hit-graph canvas (kept `display: none` unless a
 * drag interaction appends it) by picking the first visible <canvas>. */
async function sampleTableColor(page: Page): Promise<Rgba> {
  return page.evaluate(
    ({ x, y, canvasWidth }) => {
      const canvas = Array.from(document.querySelectorAll("canvas")).find(
        (c) => getComputedStyle(c).display !== "none"
      );
      if (!canvas) throw new Error("floor plan canvas not found");
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("2d context unavailable");
      const rect = canvas.getBoundingClientRect();
      const scale = rect.width / canvasWidth;
      const pixelRatio = canvas.width / rect.width;
      const px = Math.round(x * scale * pixelRatio);
      const py = Math.round(y * scale * pixelRatio);
      const { data } = ctx.getImageData(px, py, 1, 1);
      return [data[0], data[1], data[2], data[3]] as [number, number, number, number];
    },
    { x: SAMPLE_POINT.x, y: SAMPLE_POINT.y, canvasWidth: CANVAS_WIDTH }
  );
}

test.describe("Floor plan: live table status colors (#3803)", () => {
  // Drain in-flight route handlers before teardown — the SSE-stream mock's
  // handler calls page.evaluate in-page, and a request landing on it as the
  // test ends throws "page.evaluate: Test ended." and fails the test (run
  // 29116315283). Same remedy as fixtures.ts's mockedPage and
  // realtime-collaboration.spec.ts; this spec navigates twice (goto +
  // reload), doubling exposure to the race.
  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("table shape re-colors when a table-status:changed event fires", async ({ page }) => {
    const sse = await mockApi(page);
    await mockTableStatuses(page, "available");
    await mockNoBookings(page);

    await page.goto("availability/floor-plans/fp_e2e_001");
    await expect(page.getByRole("heading", { name: "Main Floor" })).toBeVisible();
    await expect(page.getByTestId("floor-plan-canvas")).toBeVisible();

    // Wait for the canvas to actually paint the table fill (alpha > 0)
    // before sampling — Konva draws on the next animation frame, not
    // synchronously with React committing.
    let availableColor: Rgba = [0, 0, 0, 0];
    await expect
      .poll(
        async () => {
          availableColor = await sampleTableColor(page);
          return availableColor[3];
        },
        { timeout: SSE_TIMEOUT_MS }
      )
      .toBeGreaterThan(0);

    // "available" is rialto's success token — green-dominant in both themes
    // (light #5e692e, dark #9aaa4c): green channel exceeds red.
    expect(availableColor[1]).toBeGreaterThan(availableColor[0]);

    // Drive the transition: reservation moves into its seated window.
    // Re-mock the snapshot AND pre-configure the next connection's SSE
    // event so both agree (see file header) — then reload to reconnect.
    await seatTable(page);
    await mockTableStatuses(page, "seated");
    const sseEventPayload = {
      type: "table-status:changed",
      venueId: "ven_e2e_001",
      timestamp: new Date().toISOString(),
      data: [{ tableId: "tbl_e2e_001", status: "seated" }],
    };
    sse.setEvents([{ type: "table-status:changed", data: sseEventPayload }]);

    await page.reload();
    await expect(page.getByRole("heading", { name: "Main Floor" })).toBeVisible();
    await expect(page.getByTestId("floor-plan-canvas")).toBeVisible();

    await expect
      .poll(async () => sampleTableColor(page), { timeout: SSE_TIMEOUT_MS })
      .not.toEqual(availableColor);
    const seatedColor = await sampleTableColor(page);

    // "seated" is rialto's error token — red-dominant in both themes
    // (light #a94134, dark #e2695a): red channel exceeds green, the
    // opposite of the "available" sample above.
    expect(seatedColor[0]).toBeGreaterThan(seatedColor[1]);
  });
});
