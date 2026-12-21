import { describe, it, expect, vi, beforeEach } from "vitest";

const prismaMock = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
}));
vi.mock("./database.js", () => ({ prisma: prismaMock }));

import {
  GEN_DAILY_CEILING_DEFAULT_USD,
  GEN_VENUE_DAILY_CEILING_DEFAULT_USD,
  GEN_GUEST_VENUE_DAILY_CEILING_DEFAULT_USD,
  resolveGenDailyCeilingUsd,
  resolveGenVenueDailyCeilingUsd,
  resolveGenGuestVenueDailyCeilingUsd,
  genCostMicroUsd,
  secondsUntilNextWindow,
  getGenSpendToday,
  getGenVenueSpendToday,
  getGenGuestVenueSpendToday,
  recordGenSpend,
  recordGenVenueSpend,
  recordGenGuestVenueSpend,
  trackGenSpend,
  trackGenGuestVenueSpend,
  isSpendTrackingDegraded,
  resetSpendTrackingForTests,
  failedGenCostMicroUsd,
  GEN_WRITE_FAILURE_LIMIT,
  GEN_DEGRADED_PROBE_MS,
} from "./gen-spend-ceiling.js";
import { GEN_MAX_OUTPUT_TOKENS } from "../lib/gen-config.js";

beforeEach(() => {
  vi.clearAllMocks();
  resetSpendTrackingForTests();
});

describe("resolveGenDailyCeilingUsd", () => {
  it("uses the conservative default when unset", () => {
    expect(resolveGenDailyCeilingUsd(undefined)).toBe(GEN_DAILY_CEILING_DEFAULT_USD);
    expect(resolveGenDailyCeilingUsd("")).toBe(GEN_DAILY_CEILING_DEFAULT_USD);
  });

  it("falls back to the default (never opens the tap) on garbage or negatives", () => {
    for (const raw of ["abc", "-5", "NaN", "Infinity"]) {
      expect(resolveGenDailyCeilingUsd(raw)).toBe(GEN_DAILY_CEILING_DEFAULT_USD);
    }
  });

  it("honours an explicit override, including 0 as a kill switch", () => {
    expect(resolveGenDailyCeilingUsd("12.5")).toBe(12.5);
    expect(resolveGenDailyCeilingUsd("0")).toBe(0);
  });
});

describe("genCostMicroUsd", () => {
  it("prices fresh input at base, output at output rate", () => {
    // 1M in @ $0.10 + 1M out @ $0.50 = $0.60
    expect(genCostMicroUsd({ inputTokens: 1_000_000, outputTokens: 1_000_000 }, {})).toBe(600_000);
  });

  it("prices cache reads at a tenth of base input, not at full rate", () => {
    const meta = { anthropic: { cacheReadInputTokens: 1_000_000, cacheCreationInputTokens: 0 } };
    // inputTokens includes the cached tokens: all 1M are cache reads = $0.01
    expect(genCostMicroUsd({ inputTokens: 1_000_000, outputTokens: 0 }, meta)).toBe(10_000);
  });

  it("prices cache writes at 1.25x base input", () => {
    const meta = { anthropic: { cacheReadInputTokens: 0, cacheCreationInputTokens: 1_000_000 } };
    expect(genCostMicroUsd({ inputTokens: 1_000_000, outputTokens: 0 }, meta)).toBe(125_000);
  });

  it("prices cache reads reported on ai@7 usage.inputTokenDetails (#7435)", () => {
    const usage = {
      inputTokens: 1_000_000,
      outputTokens: 0,
      inputTokenDetails: { cacheReadTokens: 1_000_000, cacheWriteTokens: 0 },
    };
    expect(genCostMicroUsd(usage, {})).toBe(10_000);
  });

  it("treats missing usage as zero", () => {
    expect(genCostMicroUsd({}, undefined)).toBe(0);
  });
});

describe("secondsUntilNextWindow", () => {
  it("counts down to the next UTC midnight", () => {
    expect(secondsUntilNextWindow(new Date("2026-10-22T23:59:00Z"))).toBe(60);
  });
});

describe("storage", () => {
  it("reads today's accumulated spend", async () => {
    prismaMock.$queryRaw.mockResolvedValue([{ generations: 3, cost_micro_usd: 1_500_000n }]);
    await expect(getGenSpendToday(new Date("2026-10-22T10:00:00Z"))).resolves.toEqual({
      generations: 3,
      costMicroUsd: 1_500_000,
    });
  });

  it("reports zero when the window has no row yet", async () => {
    prismaMock.$queryRaw.mockResolvedValue([]);
    await expect(getGenSpendToday()).resolves.toEqual({ generations: 0, costMicroUsd: 0 });
  });

  it("records spend with one atomic upsert", async () => {
    prismaMock.$executeRaw.mockResolvedValue(1);
    await recordGenSpend(4200, new Date("2026-10-22T10:00:00Z"));
    expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(1);
    const [strings] = prismaMock.$executeRaw.mock.calls[0] as [TemplateStringsArray];
    expect(strings.join("?")).toMatch(/ON CONFLICT/i);
  });
});

describe("write-failure tracking (the guard must not silently stop guarding)", () => {
  it("degrades after consecutive write failures and recovers on a success", async () => {
    prismaMock.$executeRaw.mockRejectedValue(new Error("read-only replica"));
    const log = { error: vi.fn() };
    for (let i = 0; i < GEN_WRITE_FAILURE_LIMIT; i++) {
      expect(isSpendTrackingDegraded()).toBe(false);
      await trackGenSpend(100, log as never);
    }
    expect(isSpendTrackingDegraded()).toBe(true);

    prismaMock.$executeRaw.mockResolvedValue(1);
    await trackGenSpend(100, log as never);
    expect(isSpendTrackingDegraded()).toBe(false);
  });
});

describe("degraded recovery (half-open probe)", () => {
  it("lets one probe request through after the cooldown, and heals on a good write", async () => {
    prismaMock.$executeRaw.mockRejectedValue(new Error("blip"));
    const log = { error: vi.fn() };
    for (let i = 0; i < GEN_WRITE_FAILURE_LIMIT; i++) await trackGenSpend(1, log as never);
    const t0 = Date.now();

    expect(isSpendTrackingDegraded(t0)).toBe(true);
    expect(isSpendTrackingDegraded(t0 + GEN_DEGRADED_PROBE_MS)).toBe(false); // the probe
    expect(isSpendTrackingDegraded(t0 + GEN_DEGRADED_PROBE_MS + 1)).toBe(true); // others still refused

    prismaMock.$executeRaw.mockResolvedValue(1);
    await trackGenSpend(1, log as never);
    expect(isSpendTrackingDegraded(t0 + GEN_DEGRADED_PROBE_MS + 2)).toBe(false);
  });
});

describe("failedGenCostMicroUsd", () => {
  it("charges the worst-case output cap for a generation that never reached onFinish", () => {
    expect(failedGenCostMicroUsd()).toBe(Math.round(GEN_MAX_OUTPUT_TOKENS * 0.5));
  });
});

describe("per-venue daily spend ceiling (#12946)", () => {
  it("defaults to $0.25/venue/day and honors valid overrides", () => {
    expect(GEN_VENUE_DAILY_CEILING_DEFAULT_USD).toBe(0.25);
    expect(resolveGenVenueDailyCeilingUsd(undefined)).toBe(0.25);
    expect(resolveGenVenueDailyCeilingUsd("bad")).toBe(0.25);
    expect(resolveGenVenueDailyCeilingUsd("-1")).toBe(0.25);
    expect(resolveGenVenueDailyCeilingUsd("0.75")).toBe(0.75);
    expect(resolveGenVenueDailyCeilingUsd("0")).toBe(0);
  });
});

describe("guest venue spend cap (#12949)", () => {
  it("defaults to $0.15/day and rejects invalid overrides", () => {
    expect(GEN_GUEST_VENUE_DAILY_CEILING_DEFAULT_USD).toBe(0.15);
    expect(resolveGenGuestVenueDailyCeilingUsd(undefined)).toBe(0.15);
    expect(resolveGenGuestVenueDailyCeilingUsd("bad")).toBe(0.15);
    expect(resolveGenGuestVenueDailyCeilingUsd("0.5")).toBe(0.5);
  });

  it("reads and upserts guest_venue scope in gen_scoped_spend_windows", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([{ generations: 3, cost_micro_usd: 12_000n }]);
    const spend = await getGenGuestVenueSpendToday("venue-1", new Date("2026-12-21T12:00:00Z"));
    expect(spend).toEqual({ generations: 3, costMicroUsd: 12_000 });
    const [qStrings] = prismaMock.$queryRaw.mock.calls[0] as [TemplateStringsArray];
    expect(qStrings.join("?")).toContain("guest_venue");

    prismaMock.$executeRaw.mockResolvedValueOnce(1);
    await recordGenGuestVenueSpend("venue-1", 4_000, new Date("2026-12-21T12:00:00Z"));
    const [eStrings] = prismaMock.$executeRaw.mock.calls[0] as [TemplateStringsArray];
    expect(eStrings.join("?")).toContain("guest_venue");
  });

  it("records guest bot spend into both global and guest_venue windows, latches degraded on failures, and heals on success", async () => {
    const log = { error: vi.fn() };
    prismaMock.$executeRaw.mockRejectedValue(new Error("db down"));
    for (let i = 0; i < GEN_WRITE_FAILURE_LIMIT; i++) {
      await trackGenGuestVenueSpend("venue-1", 1_000, log);
    }
    expect(isSpendTrackingDegraded(1_000_000)).toBe(true);

    prismaMock.$executeRaw.mockClear();
    prismaMock.$executeRaw.mockResolvedValue(1);
    await trackGenGuestVenueSpend("venue-1", 1_000, log);
    expect(isSpendTrackingDegraded(1_000_001)).toBe(false);
    expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(2);
    const sqls = prismaMock.$executeRaw.mock.calls.map((c) =>
      (c[0] as TemplateStringsArray).join("?")
    );
    expect(sqls.some((s) => s.includes("gen_spend_windows"))).toBe(true);
    expect(sqls.some((s) => s.includes("guest_venue"))).toBe(true);
  });
});

describe("per-venue spend cap", () => {
  it("reads and upserts per-venue spend in gen_scoped_spend_windows", async () => {
    prismaMock.$queryRaw.mockResolvedValueOnce([{ generations: 4, cost_micro_usd: 250_000n }]);
    await expect(
      getGenVenueSpendToday("venue-a", new Date("2026-12-20T10:00:00Z"))
    ).resolves.toEqual({ generations: 4, costMicroUsd: 250_000 });

    prismaMock.$queryRaw.mockResolvedValueOnce([]);
    await expect(getGenVenueSpendToday("venue-b")).resolves.toEqual({
      generations: 0,
      costMicroUsd: 0,
    });

    prismaMock.$executeRaw.mockResolvedValueOnce(1);
    await recordGenVenueSpend("venue-a", 12_500, new Date("2026-12-20T10:00:00Z"));
    const [strings, venueId, date, cost] = prismaMock.$executeRaw.mock.calls[0] as [
      TemplateStringsArray,
      string,
      string,
      number,
    ];
    expect(strings.join("?")).toContain("gen_scoped_spend_windows");
    expect(strings.join("?")).toMatch(/ON CONFLICT/i);
    expect(venueId).toBe("venue-a");
    expect(date).toBe("2026-12-20");
    expect(cost).toBe(12_500);
  });

  it("records both global and per-venue spend when trackGenSpend is given a venueId", async () => {
    prismaMock.$executeRaw.mockResolvedValue(1);
    const log = { error: vi.fn() };
    await trackGenSpend(5_000, log as never, "venue-a");
    expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(2);
  });
});
