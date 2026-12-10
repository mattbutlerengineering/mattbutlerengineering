/**
 * Live floor plan image spike (#11669): the real vision call on the configured
 * model, one per image. Opt-in only, it costs money. Run from services/agent:
 *
 *   RUN_FLOOR_PLAN_SPIKE=1 FLOOR_PLAN_SPIKE_DIR=/abs/path/to/images \
 *     ANTHROPIC_API_KEY=... \
 *     pnpm exec vitest run src/routes/floor-plan-image-spike.live.test.ts
 *
 * It prints a markdown table for the spike item in
 * docs/features/floor-plan-chat/breakdown.md. Keep the images outside the repo.
 */
import { describe, it, expect, vi } from "vitest";

// The harness prices calls with the spend module, which imports the database; nothing is written.
vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

import { formatSpikeReport, runSpike, spikeEnabled } from "./floor-plan-image-spike.js";
import { createAnthropicVisionClient } from "./floor-plan-vision-client.js";

describe.skipIf(!spikeEnabled(process.env))("floor plan image spike (live model)", () => {
  it("reads every image and prints the results table", { timeout: 600_000 }, async () => {
    const dir = process.env.FLOOR_PLAN_SPIKE_DIR;
    if (!dir) throw new Error("FLOOR_PLAN_SPIKE_DIR is required for the live spike");
    if (!process.env.ANTHROPIC_API_KEY) {
      throw new Error("ANTHROPIC_API_KEY is required for the live spike");
    }
    const { rows, ignored } = await runSpike(dir, createAnthropicVisionClient());
    console.info(formatSpikeReport(rows, ignored));
    // A bad key or a network fault would otherwise read as a finished run with no tables.
    expect(
      rows.some((r) => r.tables !== null),
      "no image was read; see the notes"
    ).toBe(true);
  });
});
