import { describe, it, expect } from "vitest";
import { EventProposalBodySchema, PublicProposalDeclineBodySchema } from "./event-proposal.js";

describe("EventProposalBodySchema", () => {
  const ok = { tableIds: ["t1", "t2"], pricePerHeadCents: 9500, depositCents: 50_000 };

  it("accepts an arrangement with per-head pricing and a deposit", () => {
    expect(EventProposalBodySchema.safeParse(ok).success).toBe(true);
  });

  it("accepts optional startTime, endTime, and menuId", () => {
    const r = EventProposalBodySchema.safeParse({
      ...ok,
      startTime: "18:00",
      endTime: "22:30",
      menuId: "menu-1",
    });
    expect(r.success).toBe(true);
  });

  it("accepts a minimum spend instead of a per-head price", () => {
    const r = EventProposalBodySchema.safeParse({
      tableIds: ["t1"],
      minimumSpendCents: 200_000,
      depositCents: 0,
    });
    expect(r.success).toBe(true);
  });

  it("rejects an empty arrangement", () => {
    expect(EventProposalBodySchema.safeParse({ ...ok, tableIds: [] }).success).toBe(false);
  });

  it("rejects the same table twice", () => {
    expect(EventProposalBodySchema.safeParse({ ...ok, tableIds: ["t1", "t1"] }).success).toBe(
      false
    );
  });

  it("rejects fractional or negative money", () => {
    expect(EventProposalBodySchema.safeParse({ ...ok, pricePerHeadCents: 9.5 }).success).toBe(
      false
    );
    expect(EventProposalBodySchema.safeParse({ ...ok, depositCents: -1 }).success).toBe(false);
  });

  it("rejects money above what a 32-bit column can store", () => {
    expect(
      EventProposalBodySchema.safeParse({ ...ok, pricePerHeadCents: 3_000_000_000 }).success
    ).toBe(false);
    expect(EventProposalBodySchema.safeParse({ ...ok, depositCents: 2_147_483_648 }).success).toBe(
      false
    );
  });

  it.each([
    ["bad format", { startTime: "6pm", endTime: "10pm" }],
    ["endTime without startTime", { endTime: "22:00" }],
    ["endTime equal to startTime", { startTime: "19:00", endTime: "19:00" }],
    ["endTime before startTime", { startTime: "21:00", endTime: "19:00" }],
  ])("rejects invalid time window: %s", (_label, patch) => {
    expect(EventProposalBodySchema.safeParse({ ...ok, ...patch }).success).toBe(false);
  });
});

describe("PublicProposalDeclineBodySchema", () => {
  it("accepts an empty body or trimmed note", () => {
    expect(PublicProposalDeclineBodySchema.safeParse({}).success).toBe(true);
    const parsed = PublicProposalDeclineBodySchema.safeParse({ note: "  Need 7pm instead  " });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.note).toBe("Need 7pm instead");
  });

  it("rejects notes over 1000 characters", () => {
    expect(PublicProposalDeclineBodySchema.safeParse({ note: "a".repeat(1001) }).success).toBe(
      false
    );
  });
});
