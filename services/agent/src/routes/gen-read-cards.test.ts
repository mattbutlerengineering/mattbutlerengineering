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

  describe("venue settings and floor plan reads (#11021)", () => {
    it("get_venue_settings shows each setting and profile field in staff words", () => {
      const card = describeReadResult("get_venue_settings", {
        name: "Trattoria",
        settings: {
          maxPartySize: 8,
          phone: null,
          defaultReservationDuration: 90,
          requirePhone: true,
          requireEmail: false,
          confirmationEmailEnabled: true,
          reminderEmailEnabled: null,
        },
        profile: {
          type: "fine_dining",
          cuisines: ["Italian", "Wine bar"],
          website: null,
          description: "Pasta",
        },
      });
      expect(card?.title).toBe("Venue settings");
      expect(card?.fields.map((f) => [f.label, f.value])).toEqual([
        ["Name", "Trattoria"],
        ["Largest party", "8"],
        ["Phone for larger parties", "Not set"],
        ["Booking length (minutes)", "90"],
        ["Require a phone number", "Yes"],
        ["Require an email", "No"],
        ["Send confirmation emails", "Yes"],
        ["Send reminder emails", "Not set"],
        ["Type", "Fine dining"],
        ["Cuisines", "Italian, Wine bar"],
        ["Website", "Not set"],
        ["Description", "Pasta"],
      ]);
      expect(card?.fields.every((f) => f.kind === "text")).toBe(true);
    });

    it("list_floor_plans shows one line per plan with the active one marked", () => {
      const card = describeReadResult("list_floor_plans", {
        active: "Main",
        floorPlans: [
          { name: "Main", active: true, tables: 1, capacity: 4 },
          { name: "Patio", active: false, tables: 10, capacity: 38 },
        ],
      });
      expect(card?.title).toBe("Floor plans");
      expect(card?.fields.map((f) => [f.label, f.value])).toEqual([
        ["Main", "Active, 1 table, 4 seats"],
        ["Patio", "10 tables, 38 seats"],
      ]);
    });

    it("list_floor_plans says plainly when there are none", () => {
      const card = describeReadResult("list_floor_plans", { active: null, floorPlans: [] });
      expect(card?.fields).toEqual([
        { field: "floorPlans", kind: "text", label: "Floor plans", value: "No floor plans" },
      ]);
    });

    it("makes no card for a failed or malformed read", () => {
      expect(describeReadResult("get_venue_settings", { error: "Couldn't read" })).toBeUndefined();
      expect(describeReadResult("get_venue_settings", { name: "x" })).toBeUndefined();
      expect(describeReadResult("list_floor_plans", { error: "Couldn't read" })).toBeUndefined();
      expect(describeReadResult("list_floor_plans", {})).toBeUndefined();
    });
  });

  describe("reservation reads", () => {
    const rows = [
      {
        id: "r1",
        guestName: "Ana Silva",
        guestEmail: "ana@example.com",
        guestPhone: "+15550100",
        notes: "Allergic to nuts",
        partySize: 4,
        status: "CONFIRMED",
        startTime: "2026-12-06T03:30:00Z",
        localTime: "19:30",
        localDateTime: "Sat, Dec 5, 7:30 PM",
        table: { name: "T5" },
      },
      {
        id: "r2",
        guestName: null,
        partySize: 2,
        status: "NO_SHOW",
        localDateTime: "Sat, Dec 5, 8:00 PM",
      },
    ];

    it.each(["lookup_reservation", "list_today_reservations"])(
      "%s shows one text field per booking and nothing beyond the allowlist",
      (tool) => {
        const card = describeReadResult(tool, { reservations: rows });
        expect(card?.title).toBe("Reservations");
        expect(card?.fields).toEqual([
          {
            field: "reservation-0",
            kind: "text",
            label: "Ana Silva",
            value: "Sat, Dec 5, 7:30 PM, party of 4, Confirmed, T5",
          },
          {
            field: "reservation-1",
            kind: "text",
            label: "Walk-in",
            value: "Sat, Dec 5, 8:00 PM, party of 2, No-show",
          },
        ]);
        const text = JSON.stringify(card);
        for (const secret of ["ana@example.com", "+15550100", "nuts", "r1"]) {
          expect(text).not.toContain(secret);
        }
      }
    );

    it("says plainly when there are no bookings", () => {
      expect(describeReadResult("list_today_reservations", { reservations: [] })?.fields).toEqual([
        {
          field: "reservations",
          kind: "text",
          label: "Reservations",
          value: "No reservations found",
        },
      ]);
    });
  });

  describe("get_table_status", () => {
    it("shows each table's name, status and seats only", () => {
      const card = describeReadResult("get_table_status", {
        tables: [
          { id: "t1", name: "T1", status: "AVAILABLE", capacity: 4, venueId: "v1" },
          { id: "t2", name: "Booth 2", status: "DIRTY", capacity: 2, location: "patio" },
        ],
      });
      expect(card?.title).toBe("Table status");
      expect(card?.fields).toEqual([
        { field: "table-0", kind: "text", label: "T1", value: "Available, seats 4" },
        { field: "table-1", kind: "text", label: "Booth 2", value: "Needs bussing, seats 2" },
      ]);
    });

    it("makes no card for a malformed result", () => {
      expect(describeReadResult("get_table_status", { tables: "x" })).toBeUndefined();
      expect(describeReadResult("lookup_reservation", {})).toBeUndefined();
    });
  });

  describe("list_waitlist", () => {
    it("shows each party's size, quoted wait, status and join time, and nothing else", () => {
      const card = describeReadResult("list_waitlist", {
        parties: [
          {
            guestName: "Ana",
            partySize: 4,
            position: 1,
            quotedWaitMinutes: 20,
            status: "waiting",
            joinedAt: "6:05 PM",
            guestPhone: "+15550100",
            guestEmail: "ana@example.com",
          },
          { guestName: "Bo", partySize: 1, position: 2, quotedWaitMinutes: 5, status: "notified" },
        ],
      });
      expect(card?.title).toBe("Waitlist");
      expect(card?.fields).toEqual([
        {
          field: "party-0",
          kind: "text",
          label: "Ana",
          value: "party of 4, quoted 20 min, waiting, joined 6:05 PM",
        },
        {
          field: "party-1",
          kind: "text",
          label: "Bo",
          value: "party of 1, quoted 5 min, table ready (told)",
        },
      ]);
      expect(JSON.stringify(card)).not.toMatch(/5550100|example\.com/);
    });

    it("says plainly when nobody is waiting", () => {
      expect(describeReadResult("list_waitlist", { parties: [] })?.fields).toEqual([
        { field: "parties", kind: "text", label: "Waitlist", value: "Nobody is waiting" },
      ]);
    });

    it("shows ten parties then counts the rest in one closing row", () => {
      const parties = Array.from({ length: 40 }, (_, i) => ({
        guestName: `Party ${i}`,
        partySize: 2,
        status: "waiting",
      }));
      const fields = describeReadResult("list_waitlist", { parties })?.fields ?? [];
      expect(fields).toHaveLength(11);
      expect(fields[9]?.label).toBe("Party 9");
      expect(fields[10]).toEqual({ field: "more", kind: "text", label: "More", value: "30 more" });
    });

    it("cuts a very long name at 200 characters", () => {
      const fields =
        describeReadResult("list_waitlist", {
          parties: [{ guestName: "x".repeat(500), partySize: 2, status: "waiting" }],
        })?.fields ?? [];
      expect(fields[0]?.label).toHaveLength(200);
      expect(fields[0]?.label.endsWith("…")).toBe(true);
    });

    it("leaves an unknown status out and calls a nameless party 'Party'", () => {
      const fields =
        describeReadResult("list_waitlist", {
          parties: [{ partySize: 3, status: "seated-elsewhere", quotedWaitMinutes: 10 }],
        })?.fields ?? [];
      expect(fields[0]).toEqual({
        field: "party-0",
        kind: "text",
        label: "Party",
        value: "party of 3, quoted 10 min",
      });
    });

    it("makes no card for a failed or malformed read", () => {
      expect(describeReadResult("list_waitlist", { error: "Couldn't read" })).toBeUndefined();
      expect(describeReadResult("list_waitlist", { parties: "x" })).toBeUndefined();
    });
  });

  it("makes no card for a failed read, an unmapped tool, or a malformed result", () => {
    expect(describeReadResult("list_tonight_changes", { error: "Couldn't read" })).toBeUndefined();
    expect(describeReadResult("list_closures", { changes: [] })).toBeUndefined();
    expect(describeReadResult("list_tonight_changes", "nope")).toBeUndefined();
    expect(describeReadResult("toString", {})).toBeUndefined();
  });
});
