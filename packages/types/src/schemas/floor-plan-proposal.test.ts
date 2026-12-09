import { describe, it, expect } from "vitest";
import {
  FLOOR_PLAN_PROPOSAL_MAX_ROWS,
  FloorPlanProposalBodySchema,
} from "./floor-plan-proposal.js";

const remove = { op: "remove", tableId: "t1", baseUpdatedAt: "2026-05-01T00:00:00.000Z" };

describe("FloorPlanProposalBodySchema", () => {
  it("accepts up to the row cap and refuses one more", () => {
    const rows = Array.from({ length: FLOOR_PLAN_PROPOSAL_MAX_ROWS }, () => remove);
    expect(FloorPlanProposalBodySchema.safeParse({ rows }).success).toBe(true);
    expect(FloorPlanProposalBodySchema.safeParse({ rows: [...rows, remove] }).success).toBe(false);
  });

  it.each([
    ["an unknown op", { op: "merge", tableId: "t1" }],
    ["a change with no base version", { op: "update", tableId: "t1", seats: 2 }],
    ["zero seats", { ...remove, op: "update", seats: 0 }],
    ["an add with no position", { op: "add", name: "T9", seats: 2, shape: "square" }],
  ])("refuses %s", (_label, row) => {
    expect(FloorPlanProposalBodySchema.safeParse({ rows: [row] }).success).toBe(false);
  });
});
