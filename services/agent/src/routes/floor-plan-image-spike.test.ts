import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

import type { VisionClient, VisionResult } from "./floor-plan-image-import.js";
import { JPEG_BYTES, PNG_BYTES, WEBP_BYTES } from "./floor-plan-image-fixtures.js";
import {
  formatSpikeReport,
  runSpike,
  runSpikeImage,
  spikeEnabled,
  type SpikeRow,
} from "./floor-plan-image-spike.js";

/** Haiku 5.5 bills $0.10 / MTok in, $0.50 / MTok out: 1M input tokens is $0.10. */
const read = (tables: number, inputTokens = 1_000, outputTokens = 200): VisionResult => ({
  tables: Array.from({ length: tables }, () => ({ seats: 4 })),
  usage: { inputTokens, outputTokens },
});

const fakeVision = (result: VisionResult) => ({
  readTables: vi.fn<VisionClient["readTables"]>(async () => result),
});

describe("spikeEnabled", () => {
  it("is on only for the explicit flag", () => {
    expect(spikeEnabled({ RUN_FLOOR_PLAN_SPIKE: "1" })).toBe(true);
    expect(spikeEnabled({})).toBe(false);
    expect(spikeEnabled({ RUN_FLOOR_PLAN_SPIKE: "0" })).toBe(false);
    // A directory or a key alone must never spend money.
    expect(spikeEnabled({ FLOOR_PLAN_SPIKE_DIR: "/tmp", ANTHROPIC_API_KEY: "k" })).toBe(false);
  });
});

describe("runSpikeImage", () => {
  it("counts the tables and prices the call at the configured model's rates", async () => {
    const vision = fakeVision(read(3));
    const row = await runSpikeImage("room.png", PNG_BYTES, vision);
    // 1000 * 0.1 + 200 * 0.5 = 200 micro-USD
    expect(row).toEqual({
      file: "room.png",
      tables: 3,
      costMicroUsd: 200,
      overCap: false,
      note: "",
    });
    expect(vision.readTables).toHaveBeenCalledWith(PNG_BYTES, "image/png", 2_048);
  });

  it("does not flag a cost of exactly $0.10", async () => {
    const row = await runSpikeImage("room.png", PNG_BYTES, fakeVision(read(1, 1_000_000, 0)));
    expect(row).toMatchObject({ costMicroUsd: 100_000, overCap: false });
  });

  it("flags a cost over $0.10 and still reports the tables", async () => {
    const row = await runSpikeImage("room.png", PNG_BYTES, fakeVision(read(2, 1_000_000, 2)));
    expect(row).toMatchObject({ tables: 2, costMicroUsd: 100_001, overCap: true });
  });

  it("reports a failed model call without a cost", async () => {
    const vision = { readTables: vi.fn(async () => Promise.reject(new Error("overloaded"))) };
    const row = await runSpikeImage("room.jpg", JPEG_BYTES, vision);
    expect(row).toEqual({
      file: "room.jpg",
      tables: null,
      costMicroUsd: null,
      overCap: false,
      note: "model call failed: overloaded",
    });
  });

  it("never calls the model for a file the import route would refuse", async () => {
    const vision = fakeVision(read(1));
    const row = await runSpikeImage("fake.png", JPEG_BYTES, vision);
    expect(row).toMatchObject({ tables: null, costMicroUsd: null });
    expect(row.note).toContain("not a PNG, JPEG or WebP image");
    expect(vision.readTables).not.toHaveBeenCalled();
  });
});

describe("runSpike", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "floor-plan-spike-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("reads PNG, JPEG and WebP files in name order and lists what it ignored", async () => {
    await writeFile(join(dir, "c.webp"), WEBP_BYTES);
    await writeFile(join(dir, "a.PNG"), PNG_BYTES);
    await writeFile(join(dir, "b.jpeg"), JPEG_BYTES);
    await writeFile(join(dir, "d.jpg"), JPEG_BYTES);
    await writeFile(join(dir, "phone.heic"), JPEG_BYTES);
    await writeFile(join(dir, ".DS_Store"), "x");
    await mkdir(join(dir, "nested.png"));
    const vision = fakeVision(read(1));

    const { rows, ignored } = await runSpike(dir, vision);

    expect(rows.map((r) => r.file)).toEqual(["a.PNG", "b.jpeg", "c.webp", "d.jpg"]);
    expect(vision.readTables.mock.calls.map((c) => c[1])).toEqual([
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/jpeg",
    ]);
    expect(ignored).toEqual(["phone.heic"]);
  });

  it("refuses a directory with no images", async () => {
    await expect(runSpike(dir, fakeVision(read(1)))).rejects.toThrow("No PNG, JPEG or WebP");
  });
});

describe("formatSpikeReport", () => {
  const row: SpikeRow = {
    file: "a|b.png",
    tables: 12,
    costMicroUsd: 200,
    overCap: false,
    note: "",
  };

  it("prints one row per image with blank columns for the Owner", () => {
    const report = formatSpikeReport(
      [
        row,
        { file: "big.jpg", tables: 0, costMicroUsd: 100_001, overCap: true, note: "" },
        { file: "bad.png", tables: null, costMicroUsd: null, overCap: false, note: "line\ntwo" },
      ],
      []
    );
    expect(report.split("\n").slice(0, 5)).toEqual([
      "| Image | Tables found | Tables fixed by hand | Minutes | Cost (USD) | Over $0.10 cap | Note |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      "| a\\|b.png | 12 |  |  | 0.000200 | no |  |",
      "| big.jpg | 0 |  |  | 0.100001 | YES |  |",
      "| bad.png | - |  |  | unknown | - | line two |",
    ]);
    expect(report).toContain("claude-haiku-5-5");
    expect(report).toContain("Over the cap: big.jpg");
  });

  it("names the ignored files", () => {
    expect(formatSpikeReport([row], ["phone.heic"])).toContain(
      "Ignored (not PNG, JPEG or WebP): phone.heic"
    );
  });
});
