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

  it("makes no card for a failed read, an unmapped tool, or a malformed result", () => {
    expect(describeReadResult("list_tonight_changes", { error: "Couldn't read" })).toBeUndefined();
    expect(describeReadResult("list_closures", { changes: [] })).toBeUndefined();
    expect(describeReadResult("list_tonight_changes", "nope")).toBeUndefined();
    expect(describeReadResult("toString", {})).toBeUndefined();
  });

  describe("list_waitlist", () => {
    it("shows each waiting party as one row: size, wait and joined time", () => {
      const card = describeReadResult("list_waitlist", {
        parties: [
          {
            guestName: "Ana",
            partySize: 4,
            position: 1,
            quotedWaitMinutes: 20,
            status: "waiting",
            joinedAt: "6:40 PM",
          },
          {
            guestName: "Bo",
            partySize: 2,
            position: 2,
            quotedWaitMinutes: null,
            status: "notified",
          },
        ],
      });
      expect(card?.title).toBe("Waitlist");
      expect(card?.fields).toEqual([
        {
          field: "party-0",
          kind: "text",
          label: "Ana",
          value: "Party of 4, about 20 min, joined 6:40 PM",
        },
        { field: "party-1", kind: "text", label: "Bo", value: "Party of 2, table ready" },
      ]);
    });

    it("says nobody is waiting on an empty list", () => {
      expect(describeReadResult("list_waitlist", { parties: [] })?.fields).toEqual([
        { field: "parties", kind: "text", label: "Waitlist", value: "Nobody is waiting" },
      ]);
    });

    it("makes no card for a failed or malformed result", () => {
      expect(describeReadResult("list_waitlist", { error: "x" })).toBeUndefined();
      expect(describeReadResult("list_waitlist", { parties: "no" })).toBeUndefined();
    });
  });

  describe("search_guests", () => {
    const guest = {
      id: "g1",
      venueId: "v1",
      name: "Ana Diaz",
      email: "ana@example.com",
      phone: "+15551234567",
      notes: "allergic to nuts",
      lifetimeSpend: "1200.00",
      visitCount: 7,
      riskScore: "trusted",
      tags: ["VIP", "Regular"],
    };

    it("shows name, visits, risk and tags, never contact details, notes or spend", () => {
      const card = describeReadResult("search_guests", { guests: [guest] });
      expect(card?.title).toBe("Guests");
      expect(card?.fields).toEqual([
        {
          field: "guest-0",
          kind: "text",
          label: "Ana Diaz",
          value: "7 visits, trusted, VIP, Regular",
        },
      ]);
      const text = JSON.stringify(card);
      for (const secret of ["ana@example.com", "5551234567", "nuts", "1200", "g1", "v1"]) {
        expect(text).not.toContain(secret);
      }
    });

    it("shows at most five guests and says how many more matched", () => {
      const guests = Array.from({ length: 8 }, (_, i) => ({ ...guest, name: `G${i}` }));
      const card = describeReadResult("search_guests", { guests });
      expect(card?.fields).toHaveLength(6);
      expect(card?.fields.at(-1)).toEqual({
        field: "more",
        kind: "text",
        label: "More",
        value: "3 more matched",
      });
    });

    it("says no one matched on an empty list", () => {
      expect(describeReadResult("search_guests", { guests: [] })?.fields[0]?.value).toBe(
        "No guests matched"
      );
    });
  });

  describe("list_lapsing_guests", () => {
    it("shows each lapsing guest with days since the last visit and any win-back", () => {
      const card = describeReadResult("list_lapsing_guests", {
        guests: [
          {
            name: "Ana",
            daysSinceLastVisit: 90,
            daysOverdue: 30,
            lastWinBackAt: null,
            winBackAttemptedAt: null,
          },
          {
            name: "Bo",
            daysSinceLastVisit: 60,
            daysOverdue: 5,
            lastWinBackAt: "2026-12-01T10:00:00Z",
            winBackAttemptedAt: null,
          },
        ],
      });
      expect(card?.title).toBe("Lapsing guests");
      expect(card?.fields).toEqual([
        {
          field: "guest-0",
          kind: "text",
          label: "Ana",
          value: "Last visit 90 days ago, 30 days overdue",
        },
        {
          field: "guest-1",
          kind: "text",
          label: "Bo",
          value: "Last visit 60 days ago, 5 days overdue, win-back sent",
        },
      ]);
    });

    it("says no one is lapsing on an empty list", () => {
      expect(describeReadResult("list_lapsing_guests", { guests: [] })?.fields[0]?.value).toBe(
        "No lapsing guests"
      );
    });
  });

  describe("get_deposit_status", () => {
    it("shows status and amount, never a payment detail", () => {
      const card = describeReadResult("get_deposit_status", {
        hasDeposit: true,
        status: "partial_refunded",
        amountCents: 5000,
        currency: "USD",
        heldAt: "2026-12-01T10:00:00Z",
        stripePaymentIntentId: "pi_secret",
      });
      expect(card?.title).toBe("Deposit");
      expect(card?.fields).toEqual([
        { field: "status", kind: "text", label: "Status", value: "Partly refunded" },
        { field: "amount", kind: "text", label: "Amount", value: "50.00 USD" },
      ]);
      expect(JSON.stringify(card)).not.toContain("pi_secret");
    });

    it("says plainly when there is no deposit", () => {
      expect(
        describeReadResult("get_deposit_status", { hasDeposit: false, note: "x" })?.fields
      ).toEqual([{ field: "status", kind: "text", label: "Deposit", value: "No deposit" }]);
    });

    it("makes no card for an unknown status", () => {
      expect(describeReadResult("get_deposit_status", { hasDeposit: true })).toBeUndefined();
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
      expect(card?.fields.at(-1)).toMatchObject({ label, value: "20.00 USD" });
    });

    it("makes no card for a reservation from another venue", () => {
      expect(describeReadResult("get_deposit_status", { error: "not found" })).toBeUndefined();
    });
  });

  describe("get_venue_settings", () => {
    it("shows the name, booking settings and profile in staff words, skipping unset ones", () => {
      const card = describeReadResult("get_venue_settings", {
        name: "Trattoria",
        settings: {
          maxPartySize: 10,
          phone: null,
          defaultReservationDuration: 90,
          requirePhone: true,
          requireEmail: false,
          confirmationEmailEnabled: true,
          reminderEmailEnabled: null,
        },
        profile: {
          type: "Italian",
          cuisines: ["Pasta", "Pizza"],
          website: null,
          description: null,
        },
      });
      expect(card?.title).toBe("Venue settings");
      expect(card?.fields).toEqual([
        { field: "name", kind: "text", label: "Name", value: "Trattoria" },
        { field: "maxPartySize", kind: "text", label: "Largest party", value: "10" },
        {
          field: "defaultReservationDuration",
          kind: "text",
          label: "Booking length",
          value: "90 min",
        },
        { field: "requirePhone", kind: "text", label: "Phone required", value: "Yes" },
        { field: "requireEmail", kind: "text", label: "Email required", value: "No" },
        {
          field: "confirmationEmailEnabled",
          kind: "text",
          label: "Confirmation emails",
          value: "On",
        },
        { field: "type", kind: "text", label: "Type", value: "Italian" },
        { field: "cuisines", kind: "text", label: "Cuisines", value: "Pasta, Pizza" },
      ]);
    });

    it("shows the profile type by its label, and makes no card without settings", () => {
      const card = describeReadResult("get_venue_settings", {
        name: "T",
        settings: {},
        profile: { type: "fine_dining" },
      });
      expect(card?.fields.find((f) => f.field === "type")?.value).toBe("Fine dining");
      expect(describeReadResult("get_venue_settings", { name: "x" })).toBeUndefined();
      expect(describeReadResult("get_venue_settings", { error: "Couldn't read" })).toBeUndefined();
    });

    it("clips a very long description so the field list stays readable", () => {
      const card = describeReadResult("get_venue_settings", {
        name: "T",
        settings: {},
        profile: { description: "x".repeat(5000) },
      });
      const value = card?.fields.find((f) => f.field === "description")?.value as string;
      expect(value.length).toBeLessThanOrEqual(200);
      expect(value.endsWith("…")).toBe(true);
    });
  });

  describe("list_floor_plans", () => {
    it("shows each plan with its tables and seats, the active one marked", () => {
      const card = describeReadResult("list_floor_plans", {
        active: "Main",
        floorPlans: [
          { name: "Main", active: true, tables: 12, capacity: 40 },
          { name: "Patio", active: false, tables: 1, capacity: 2 },
        ],
      });
      expect(card?.title).toBe("Floor plans");
      expect(card?.fields).toEqual([
        { field: "plan-0", kind: "text", label: "Main", value: "Active, 12 tables, 40 seats" },
        { field: "plan-1", kind: "text", label: "Patio", value: "1 table, 2 seats" },
      ]);
    });

    it("says there are no floor plans on an empty list", () => {
      expect(
        describeReadResult("list_floor_plans", { active: null, floorPlans: [] })?.fields[0]?.value
      ).toBe("No floor plans yet");
    });
  });

  it("clips very long names and caps a long list", () => {
    const parties = Array.from({ length: 40 }, (_, i) => ({
      guestName: "N".repeat(500) + i,
      partySize: 2,
      position: i,
      quotedWaitMinutes: 5,
      status: "waiting",
    }));
    const card = describeReadResult("list_waitlist", { parties });
    expect(card?.fields.length).toBeLessThanOrEqual(11);
    for (const f of card?.fields ?? []) expect(f.label.length).toBeLessThanOrEqual(200);
    expect(card?.fields.at(-1)?.value).toBe("30 more not shown");
  });

  it("builds a card only from the output it is given, so another venue's data cannot enter", () => {
    const own = describeReadResult("list_waitlist", {
      parties: [
        { guestName: "Own", partySize: 2, position: 1, quotedWaitMinutes: 5, status: "waiting" },
      ],
    });
    const other = describeReadResult("list_waitlist", {
      parties: [
        {
          guestName: "Other Venue",
          partySize: 9,
          position: 1,
          quotedWaitMinutes: 5,
          status: "waiting",
        },
      ],
    });
    expect(JSON.stringify(own)).not.toContain("Other Venue");
    expect(JSON.stringify(other)).not.toContain("Own");
  });
});
