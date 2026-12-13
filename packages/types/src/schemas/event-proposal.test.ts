import { describe, it, expect } from "vitest";
import { EventProposalBodySchema } from "./event-proposal.js";

describe("EventProposalBodySchema", () => {
  const ok = { tableIds: ["t1", "t2"], pricePerHeadCents: 9500, depositCents: 50_000 };

  it("accepts an arrangement with per-head pricing and a deposit", () => {
    expect(EventProposalBodySchema.safeParse(ok).success).toBe(true);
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
});
