import { describe, it, expect, vi, beforeEach } from "vitest";

const store = vi.hoisted(() => new Map<string, number>());

const prismaMock = vi.hoisted(() => ({
  $queryRaw: vi.fn(async (_strings: TemplateStringsArray, userId: string, date: string) => {
    const val = store.get(`${userId}:${date}`);
    return val === undefined ? [] : [{ cost_micro_usd: BigInt(val) }];
  }),
  $executeRaw: vi.fn(
    async (
      _strings: TemplateStringsArray,
      userId: string,
      date: string,
      _genDelta: number,
      _initialCost: number,
      delta: number
    ) => {
      const key = `${userId}:${date}`;
      const current = store.get(key) ?? 0;
      store.set(key, Math.max(0, current + delta));
      return 1;
    }
  ),
}));

vi.mock("./database.js", () => ({ prisma: prismaMock }));

import {
  GEN_ONBOARDING_CEILING_DEFAULT_USD,
  addOnboardingSpend,
  isOnboardingCeilingReached,
  resolveOnboardingCeilingUsd,
} from "./gen-onboarding-ceiling.js";

describe("resolveOnboardingCeilingUsd", () => {
  it("defaults to $0.05 when unset, blank or invalid", () => {
    expect(GEN_ONBOARDING_CEILING_DEFAULT_USD).toBe(0.05);
    expect(resolveOnboardingCeilingUsd(undefined)).toBe(0.05);
    expect(resolveOnboardingCeilingUsd(" ")).toBe(0.05);
    expect(resolveOnboardingCeilingUsd("abc")).toBe(0.05);
    expect(resolveOnboardingCeilingUsd("-1")).toBe(0.05);
  });

  it("reads a valid override, including zero", () => {
    expect(resolveOnboardingCeilingUsd("0.2")).toBe(0.2);
    expect(resolveOnboardingCeilingUsd("0")).toBe(0);
  });
});

describe("persisted onboarding spend (#12946)", () => {
  beforeEach(() => {
    store.clear();
    vi.clearAllMocks();
  });

  it("persists per-user spend in gen_scoped_spend_windows until the ceiling is reached", async () => {
    const now = Date.UTC(2026, 11, 20, 12, 0, 0);
    await expect(isOnboardingCeilingReached("u1", 50_000, now)).resolves.toBe(false);
    await addOnboardingSpend("u1", 30_000, now);
    await expect(isOnboardingCeilingReached("u1", 50_000, now)).resolves.toBe(false);
    await addOnboardingSpend("u1", 20_000, now);
    await expect(isOnboardingCeilingReached("u1", 50_000, now)).resolves.toBe(true);

    const [sql] = prismaMock.$executeRaw.mock.calls[0]!;
    expect(sql.join("?")).toContain("gen_scoped_spend_windows");
    expect(sql.join("?")).toMatch(/ON CONFLICT/i);
  });

  it("keys spend by user without leaking across users", async () => {
    const now = Date.UTC(2026, 11, 20, 12, 0, 0);
    await addOnboardingSpend("u1", 60_000, now);
    await expect(isOnboardingCeilingReached("u2", 50_000, now)).resolves.toBe(false);
  });

  it("clamps negative reservation settlements at zero", async () => {
    const now = Date.UTC(2026, 11, 20, 12, 0, 0);
    await addOnboardingSpend("u1", 10_000, now);
    await addOnboardingSpend("u1", -25_000, now);
    await expect(isOnboardingCeilingReached("u1", 1, now)).resolves.toBe(false);
  });

  it("rolls over to a fresh window on the next UTC day", async () => {
    const day1 = Date.UTC(2026, 11, 20, 23, 59, 0);
    const day2 = Date.UTC(2026, 11, 21, 0, 1, 0);
    await addOnboardingSpend("u1", 60_000, day1);
    await expect(isOnboardingCeilingReached("u1", 50_000, day1)).resolves.toBe(true);
    await expect(isOnboardingCeilingReached("u1", 50_000, day2)).resolves.toBe(false);
  });
});
