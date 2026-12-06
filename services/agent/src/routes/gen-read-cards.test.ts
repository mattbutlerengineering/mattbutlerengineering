import { describe, it, expect } from "vitest";
import { describeReadResult } from "./gen-read-cards.js";

describe("describeReadResult", () => {
  it("shows each tonight change as a read-only text field, labelled in staff words", () => {
    const card = describeReadResult("list_tonight_changes", {
      changes: [
        { change: "close_early", closeAt: "9:30 PM", service: "Dinner" },
        { change: "block_tables", tables: ["T1", "T2"], from: "7:00 PM", to: "8:00 PM" },
        { change: "pacing", covers: 12 },
        { change: "pause_online" },
      ],
      undoable: { summary: "Closed early at 9:30 PM", at: "2026-12-05T20:00:00Z" },
    });
    expect(card?.title).toBe("Tonight's changes");
    expect(card?.fields).toEqual([
      { field: "change-0", kind: "text", label: "Close early", value: "9:30 PM, Dinner" },
      {
        field: "change-1",
        kind: "text",
        label: "Block tables",
        value: "T1, T2, 7:00 PM to 8:00 PM",
      },
      { field: "change-2", kind: "text", label: "Cap covers per slot", value: "12" },
      { field: "change-3", kind: "text", label: "Pause online booking", value: "In force" },
      { field: "undoable", kind: "text", label: "Can undo", value: "Closed early at 9:30 PM" },
    ]);
  });

  it("says plainly when nothing is in force", () => {
    const card = describeReadResult("list_tonight_changes", { changes: [], undoable: null });
    expect(card?.fields).toEqual([
      { field: "changes", kind: "text", label: "Tonight", value: "No changes in force" },
    ]);
  });

  describe("guest reads (#11017)", () => {
    const guest = (over: Record<string, unknown>) => ({
      name: "Ada Park",
      email: "ada@example.com",
      phone: "+15555550199",
      notes: "secret note",
      totalSpend: 900,
      visitCount: 4,
      riskScore: "low",
      tags: ["VIP"],
      ...over,
    });

    it("search_guests shows one line per guest and never contact, notes or spend", () => {
      const card = describeReadResult("search_guests", {
        guests: [guest({}), guest({ name: "Bo Lee", visitCount: 1, riskScore: "high", tags: [] })],
      });
      expect(card?.title).toBe("Guests");
      expect(card?.fields.map((f) => [f.label, f.value])).toEqual([
        ["Ada Park", "4 visits, risk low, VIP"],
        ["Bo Lee", "1 visit, risk high"],
      ]);
      expect(JSON.stringify(card)).not.toMatch(/example\.com|5555550199|secret|900/);
    });

    it("search_guests shows five guests then says how many more matched", () => {
      const guests = Array.from({ length: 7 }, (_, i) => guest({ name: `G${i}` }));
      const card = describeReadResult("search_guests", { guests });
      expect(card?.fields).toHaveLength(6);
      expect(card?.fields[5]).toMatchObject({ label: "More", value: "2 more matched" });
    });

    it("search_guests says plainly when no guest matched", () => {
      const card = describeReadResult("search_guests", { guests: [] });
      expect(card?.fields).toEqual([
        { field: "guests", kind: "text", label: "Guests", value: "No guest matched" },
      ]);
    });

    it("list_lapsing_guests shows days overdue and win-back state, no contact", () => {
      const card = describeReadResult("list_lapsing_guests", {
        guests: [
          {
            name: "Ada Park",
            daysSinceLastVisit: 90,
            daysOverdue: 30,
            lastWinBackAt: null,
            winBackAttemptedAt: null,
          },
          {
            name: "Bo Lee",
            daysSinceLastVisit: 70,
            daysOverdue: 10,
            lastWinBackAt: "2026-12-01T10:00:00Z",
            winBackAttemptedAt: null,
          },
        ],
      });
      expect(card?.title).toBe("Lapsing guests");
      expect(card?.fields.map((f) => [f.label, f.value])).toEqual([
        ["Ada Park", "30 days overdue, last visit 90 days ago"],
        ["Bo Lee", "10 days overdue, last visit 70 days ago, win-back sent"],
      ]);
    });
  });

  describe("get_deposit_status (#11017)", () => {
    it("shows status and amount, never timestamps or payment detail", () => {
      const card = describeReadResult("get_deposit_status", {
        hasDeposit: true,
        status: "partial_refunded",
        amountCents: 5000,
        currency: "usd",
        heldAt: "2026-12-01T10:00:00Z",
        refundAmountCents: 2000,
      });
      expect(card?.title).toBe("Deposit");
      expect(card?.fields.map((f) => [f.label, f.value])).toEqual([
        ["Status", "Partially refunded"],
        ["Amount", "$50.00"],
        ["Refund", "$20.00"],
      ]);
    });

    it.each([
      ["refunded", "Refund"],
      ["partial_refunded", "Refund"],
      ["forfeited", "Owed back to guest"],
    ])("labels the %s refund amount as %s", (status, label) => {
      const card = describeReadResult("get_deposit_status", {
        hasDeposit: true,
        status,
        amountCents: 5000,
        currency: "usd",
        refundAmountCents: 2000,
      });
      expect(card?.fields.at(-1)).toMatchObject({ label, value: "$20.00" });
    });

    it("says plainly when there is no deposit", () => {
      const card = describeReadResult("get_deposit_status", { hasDeposit: false, note: "x" });
      expect(card?.fields).toEqual([
        { field: "deposit", kind: "text", label: "Deposit", value: "No deposit" },
      ]);
    });

    it("makes no card for a reservation from another venue", () => {
      expect(describeReadResult("get_deposit_status", { error: "not found" })).toBeUndefined();
    });
  });

  it("makes no card for a failed read, an unmapped tool, or a malformed result", () => {
    expect(describeReadResult("list_tonight_changes", { error: "Couldn't read" })).toBeUndefined();
    expect(describeReadResult("list_closures", { changes: [] })).toBeUndefined();
    expect(describeReadResult("list_tonight_changes", "nope")).toBeUndefined();
    expect(describeReadResult("toString", {})).toBeUndefined();
  });
});
