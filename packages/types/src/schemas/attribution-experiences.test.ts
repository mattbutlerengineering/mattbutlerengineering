import { describe, it, expect } from "vitest";
import {
  RESERVATION_SOURCES,
  PUBLIC_RESERVATION_SOURCES,
  ReservationSourceSchema,
  PublicReservationSourceSchema,
  ReservationSchema,
  PublicHoldConfirmBodySchema,
  PublicReservationBodySchema,
  CreateReservationBodySchema,
  UpdateVenueBodySchema,
  BookingExperienceSchema,
  BookingExperiencesSchema,
  toPublicBookingExperiences,
  EndOfServiceSummarySchema,
} from "../index.js";

describe("ReservationSourceSchema (#12879)", () => {
  it("accepts every canonical booking source", () => {
    expect(RESERVATION_SOURCES).toEqual([
      "direct",
      "embed",
      "qr",
      "waitlist_backfill",
      "win_back",
      "regulars_club",
      "event_proposal",
      "group_overflow",
      "guest_agent",
      "post_visit",
      "staff",
    ]);
    for (const source of RESERVATION_SOURCES) {
      expect(ReservationSourceSchema.parse(source)).toBe(source);
    }
  });

  it("rejects unknown booking sources", () => {
    expect(ReservationSourceSchema.safeParse("opentable").success).toBe(false);
    expect(ReservationSourceSchema.safeParse("").success).toBe(false);
  });

  it("restricts PublicReservationSourceSchema and public routes to non-privileged channels", () => {
    expect(PUBLIC_RESERVATION_SOURCES).toEqual([
      "direct",
      "embed",
      "qr",
      "win_back",
      "group_overflow",
      "post_visit",
    ]);
    for (const source of PUBLIC_RESERVATION_SOURCES) {
      expect(PublicReservationSourceSchema.parse(source)).toBe(source);
    }
    for (const forbidden of [
      "staff",
      "event_proposal",
      "regulars_club",
      "waitlist_backfill",
      "guest_agent",
    ]) {
      expect(PublicReservationSourceSchema.safeParse(forbidden).success).toBe(false);
      expect(
        PublicHoldConfirmBodySchema.safeParse({ guestName: "Ada", source: forbidden }).success
      ).toBe(false);
      expect(
        PublicReservationBodySchema.safeParse({
          holdId: "h1",
          guestName: "Ada",
          guestEmail: "ada@example.com",
          source: forbidden,
        }).success
      ).toBe(false);
    }
  });

  it("allows optional source on public confirm, public reservation, and staff create bodies", () => {
    expect(PublicHoldConfirmBodySchema.parse({ guestName: "Ada", source: "qr" }).source).toBe("qr");
    expect(
      PublicHoldConfirmBodySchema.safeParse({ guestName: "Ada", source: "unknown" }).success
    ).toBe(false);

    expect(
      PublicReservationBodySchema.parse({
        holdId: "h1",
        guestName: "Ada",
        guestEmail: "ada@example.com",
        source: "win_back",
      }).source
    ).toBe("win_back");

    expect(
      CreateReservationBodySchema.parse({
        date: "2026-12-20",
        startTime: "2026-12-20T19:00:00Z",
        endTime: "2026-12-20T20:30:00Z",
        partySize: 2,
        tableId: "t1",
        source: "staff",
      }).source
    ).toBe("staff");
  });

  it("accepts nullable/optional source on ReservationSchema", () => {
    const base = {
      id: "r1",
      date: "2026-12-20",
      startTime: "2026-12-20T19:00:00Z",
      endTime: "2026-12-20T20:30:00Z",
      partySize: 2,
      status: "CONFIRMED",
      notes: null,
      cancellationReason: null,
      cancellationNote: null,
      occasion: null,
      seatingPreference: null,
      guestName: "Ada",
      guestEmail: "ada@example.com",
      guestPhone: null,
      guestId: null,
      userId: null,
      tableId: "t1",
      venueId: "v1",
      createdAt: "2026-12-20T10:00:00Z",
      updatedAt: "2026-12-20T10:00:00Z",
    };
    expect(ReservationSchema.parse({ ...base, source: "direct" }).source).toBe("direct");
    expect(ReservationSchema.parse({ ...base, source: null }).source).toBeNull();
    expect(ReservationSchema.parse(base).source).toBeUndefined();
  });
});

describe("BookingExperienceSchema & Venue.settings validation (#12879)", () => {
  it("accepts valid prepaid and non-prepaid experiences", () => {
    const parsed = BookingExperienceSchema.parse({
      id: "tasting-menu",
      name: "Chef's Counter Tasting",
      description: "Seven-course seasonal tasting menu.",
      prepayCents: 12500,
    });
    expect(parsed).toEqual({
      id: "tasting-menu",
      name: "Chef's Counter Tasting",
      description: "Seven-course seasonal tasting menu.",
      prepayCents: 12500,
      active: true,
    });

    expect(
      BookingExperienceSchema.parse({ id: "patio", name: "Sunset Patio", prepayCents: 0 })
        .prepayCents
    ).toBe(0);
  });

  it("rejects invalid prepayCents bounds and blank names", () => {
    expect(
      BookingExperienceSchema.safeParse({ id: "x", name: "Bad", prepayCents: -1 }).success
    ).toBe(false);
    expect(
      BookingExperienceSchema.safeParse({ id: "x", name: "Bad", prepayCents: 12.5 }).success
    ).toBe(false);
    expect(
      BookingExperienceSchema.safeParse({ id: "x", name: "Bad", prepayCents: 2_147_483_648 })
        .success
    ).toBe(false);
    expect(BookingExperienceSchema.safeParse({ id: "x", name: "   " }).success).toBe(false);
    expect(BookingExperienceSchema.safeParse({ id: "   ", name: "Valid" }).success).toBe(false);
    expect(BookingExperienceSchema.parse({ id: "  chef  ", name: "Chef" }).id).toBe("chef");
  });

  it("rejects duplicate experience IDs and enforces max 12 experiences", () => {
    expect(
      BookingExperiencesSchema.safeParse([
        { id: "tasting", name: "First" },
        { id: " tasting ", name: "Duplicate after trim" },
      ]).success
    ).toBe(false);
    const thirteen = Array.from({ length: 13 }, (_, i) => ({ id: `e-${i}`, name: `Exp ${i}` }));
    expect(BookingExperiencesSchema.safeParse(thirteen).success).toBe(false);
  });

  it("toPublicBookingExperiences filters inactive experiences and fails closed", () => {
    const active = { id: "a", name: "Chef's Table", prepayCents: 9500, active: true };
    const inactive = { id: "b", name: "Hidden", prepayCents: 5000, active: false };
    expect(toPublicBookingExperiences([active, inactive])).toEqual([active]);
    expect(toPublicBookingExperiences("not-an-array")).toEqual([]);
    expect(toPublicBookingExperiences([{ id: "bad", name: "" }])).toEqual([]);
  });

  it("validates settings.autoWinBackEnabled, top-level autoWinBackEnabled, and settings.experiences on UpdateVenueBodySchema", () => {
    expect(UpdateVenueBodySchema.parse({ autoWinBackEnabled: true }).autoWinBackEnabled).toBe(true);
    expect(UpdateVenueBodySchema.safeParse({ autoWinBackEnabled: "yes" }).success).toBe(false);
    expect(
      UpdateVenueBodySchema.parse({
        settings: {
          autoWinBackEnabled: true,
          experiences: [{ id: "e1", name: "Omakase", prepayCents: 15000 }],
        },
      }).settings?.autoWinBackEnabled
    ).toBe(true);

    expect(
      UpdateVenueBodySchema.safeParse({ settings: { autoWinBackEnabled: "yes" } }).success
    ).toBe(false);
    expect(
      UpdateVenueBodySchema.safeParse({
        settings: { experiences: [{ id: "e1", name: "Bad", prepayCents: -50 }] },
      }).success
    ).toBe(false);
  });
});

describe("EndOfServiceSummarySchema attribution (#12879)", () => {
  it("accepts optional channel attribution summary", () => {
    const parsed = EndOfServiceSummarySchema.parse({
      date: "2026-12-20",
      venueId: "v1",
      covers: 40,
      tableTurns: 12,
      noShows: 1,
      turnedAway: null,
      attribution: {
        directCovers: 30,
        directDepositCents: 45000,
        totalDepositCents: 50000,
        bySource: [
          { source: "direct", covers: 20, reservations: 6, depositCents: 30000 },
          { source: "win_back", covers: 10, reservations: 3, depositCents: 15000 },
          { source: "staff", covers: 10, reservations: 3, depositCents: 5000 },
        ],
      },
    });
    expect(parsed.attribution?.directCovers).toBe(30);
    expect(parsed.attribution?.bySource).toHaveLength(3);
  });
});
