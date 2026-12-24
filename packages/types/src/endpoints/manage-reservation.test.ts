import { describe, expect, it } from "vitest";
import {
  manageReservationEndpoints,
  MANAGE_RESERVATION_PATH,
  ManageReservationLookupSchema,
} from "./manage-reservation.js";

const statuses = (def: { responses: object }) => Object.keys(def.responses).map(Number);

describe("manageReservationEndpoints", () => {
  it("shares the one manage path, PATCH to modify and DELETE to cancel", () => {
    expect(MANAGE_RESERVATION_PATH).toBe("/public/v1/reservations/manage");
    expect(manageReservationEndpoints.modify.method).toBe("PATCH");
    expect(manageReservationEndpoints.cancel.method).toBe("DELETE");
    expect(manageReservationEndpoints.modify.path).toBe(MANAGE_RESERVATION_PATH);
    expect(manageReservationEndpoints.cancel.path).toBe(MANAGE_RESERVATION_PATH);
  });

  it("declares every status the routes answer today", () => {
    expect(statuses(manageReservationEndpoints.modify)).toEqual([
      200, 400, 401, 403, 404, 409, 410, 422, 500,
    ]);
    expect(statuses(manageReservationEndpoints.cancel)).toEqual([
      200, 400, 401, 403, 404, 409, 410, 500,
    ]);
  });

  it("serialises the guest-facing view only", () => {
    const view = {
      id: "r1",
      date: "2026-12-05",
      startTime: "2026-12-05T18:00:00.000Z",
      endTime: "2026-12-05T19:30:00.000Z",
      partySize: 2,
      guestName: null,
      guestEmail: null,
      status: "CONFIRMED",
      notes: null,
    };
    const body = manageReservationEndpoints.modify.responses[200].body;
    expect(body.safeParse({ data: { reservation: view } }).success).toBe(true);
    expect(body.safeParse({ data: { reservation: { ...view, partySize: "2" } } }).success).toBe(
      false
    );
  });

  it("accepts the manage route's lookup body, including a null tonight note", () => {
    const parsed = ManageReservationLookupSchema.safeParse({
      reservation: {
        id: "r1",
        date: "2026-12-20",
        startTime: "2026-12-20T23:00:00.000Z",
        endTime: "2026-12-21T00:15:00.000Z",
        partySize: 2,
        guestName: "Schema Probe",
        guestEmail: "schema-probe@example.com",
        status: "CONFIRMED",
        notes: null,
      },
      venueCancellation: null,
      guestSignals: { late: 0, arrived: 0 },
      venue: {
        id: "demo-venue-bistro",
        name: "Demo Bistro",
        slug: "demo-bistro",
        ianaTimezone: "America/New_York",
        phone: "(206) 555-0142",
        modificationCutoffHours: null,
        maxPartySizeChange: null,
        tonightNote: null,
      },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.venue?.tonightNote).toBeNull();
  });

  it("still accepts a lookup body that omits tonightNote", () => {
    const parsed = ManageReservationLookupSchema.safeParse({
      reservation: {
        id: "r1",
        date: "2026-12-20",
        startTime: "2026-12-20T23:00:00.000Z",
        endTime: "2026-12-21T00:15:00.000Z",
        partySize: 2,
        guestName: null,
        guestEmail: null,
        status: "CONFIRMED",
        notes: null,
      },
      venue: {
        id: "v",
        name: "V",
        slug: "v",
        ianaTimezone: "UTC",
      },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.venue?.tonightNote).toBeUndefined();
  });

  it("accepts a guest-safe deposit projection on the lookup body", () => {
    const parsed = ManageReservationLookupSchema.safeParse({
      reservation: {
        id: "r1",
        date: "2026-12-20",
        startTime: "2026-12-20T23:00:00.000Z",
        endTime: "2026-12-21T00:15:00.000Z",
        partySize: 2,
        guestName: "Jane Doe",
        guestEmail: "jane@example.com",
        status: "CONFIRMED",
        notes: null,
      },
      venue: {
        id: "v",
        name: "V",
        slug: "v",
        ianaTimezone: "UTC",
      },
      deposit: {
        status: "held",
        amountCents: 5000,
        currency: "usd",
        refundAmountCents: null,
      },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.deposit).toEqual({
        status: "held",
        amountCents: 5000,
        currency: "usd",
        refundAmountCents: null,
      });
    }
  });

  it("accepts timeUpgradeEligibility on the lookup body and rejects unknown channels", () => {
    const base = {
      reservation: {
        id: "r1",
        date: "2026-12-20",
        startTime: "2026-12-20T23:00:00.000Z",
        endTime: "2026-12-21T00:15:00.000Z",
        partySize: 2,
        guestName: "Jane Doe",
        guestEmail: "jane@example.com",
        status: "CONFIRMED",
        notes: null,
      },
      venue: {
        id: "v",
        name: "V",
        slug: "v",
        ianaTimezone: "UTC",
      },
    };

    const eligible = ManageReservationLookupSchema.safeParse({
      ...base,
      timeUpgradeEligibility: {
        eligible: true,
        cutoffAt: "2026-12-20T21:00:00.000Z",
        notificationChannels: ["email"],
      },
    });
    expect(eligible.success).toBe(true);
    if (eligible.success) {
      expect(eligible.data.timeUpgradeEligibility).toEqual({
        eligible: true,
        cutoffAt: "2026-12-20T21:00:00.000Z",
        notificationChannels: ["email"],
      });
    }

    const ineligible = ManageReservationLookupSchema.safeParse({
      ...base,
      timeUpgradeEligibility: {
        eligible: false,
        reason: "CUTOFF_PASSED",
        cutoffAt: "2026-12-20T21:00:00.000Z",
        notificationChannels: ["email", "sms"],
      },
    });
    expect(ineligible.success).toBe(true);

    const badChannel = ManageReservationLookupSchema.safeParse({
      ...base,
      timeUpgradeEligibility: {
        eligible: true,
        notificationChannels: ["push"],
      },
    });
    expect(badChannel.success).toBe(false);
  });

  it("allows an empty cancel body", () => {
    expect(manageReservationEndpoints.cancel.body.safeParse({}).success).toBe(true);
  });

  it("keeps a validation 400's details member, as the unschema'd routes sent it", () => {
    const body = manageReservationEndpoints.modify.responses[400].body;
    const out = body.parse({
      type: "about:blank",
      title: "Bad Request",
      status: 400,
      detail: "body/partySize must be >= 1",
      details: { validation: [{ keyword: "minimum" }] },
    });
    expect(out).toHaveProperty("details.validation");
  });
});
