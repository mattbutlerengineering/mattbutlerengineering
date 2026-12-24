import { describe, it, expect } from "vitest";
import {
  CreateSlotAlertBodySchema,
  SlotAlertResponseSchema,
  ClaimSlotAlertResponseSchema,
} from "./slot-alert.js";

describe("CreateSlotAlertBodySchema", () => {
  const validBase = {
    date: "2026-07-18",
    windowStartMin: 18 * 60,
    windowEndMin: 20 * 60,
    partySize: 4,
    guestName: "Alex Rivera",
    guestEmail: "alex@example.com",
    notificationConsentAt: "2026-07-10T12:00:00.000Z",
  };

  it("accepts a valid email-only payload", () => {
    const parsed = CreateSlotAlertBodySchema.safeParse(validBase);
    expect(parsed.success).toBe(true);
  });

  it("accepts a valid phone-only payload", () => {
    const { guestEmail: _omit, ...withoutEmail } = validBase;
    const parsed = CreateSlotAlertBodySchema.safeParse({
      ...withoutEmail,
      guestPhone: "+1 (555) 234-5678",
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects when neither guestEmail nor guestPhone is provided", () => {
    const { guestEmail: _omit, ...noContact } = validBase;
    const parsed = CreateSlotAlertBodySchema.safeParse(noContact);
    expect(parsed.success).toBe(false);
  });

  it("rejects when windowStartMin >= windowEndMin", () => {
    expect(
      CreateSlotAlertBodySchema.safeParse({
        ...validBase,
        windowStartMin: 1140,
        windowEndMin: 1140,
      }).success
    ).toBe(false);
    expect(
      CreateSlotAlertBodySchema.safeParse({
        ...validBase,
        windowStartMin: 1200,
        windowEndMin: 1140,
      }).success
    ).toBe(false);
  });

  it("enforces INT bounds on windowStartMin, windowEndMin, and partySize", () => {
    expect(CreateSlotAlertBodySchema.safeParse({ ...validBase, windowStartMin: -1 }).success).toBe(
      false
    );
    expect(CreateSlotAlertBodySchema.safeParse({ ...validBase, windowEndMin: 1441 }).success).toBe(
      false
    );
    expect(
      CreateSlotAlertBodySchema.safeParse({ ...validBase, windowStartMin: 1080.5 }).success
    ).toBe(false);
    expect(CreateSlotAlertBodySchema.safeParse({ ...validBase, partySize: 0 }).success).toBe(false);
    expect(CreateSlotAlertBodySchema.safeParse({ ...validBase, partySize: 51 }).success).toBe(
      false
    );
  });

  it("rejects malformed or impossible calendar dates", () => {
    expect(CreateSlotAlertBodySchema.safeParse({ ...validBase, date: "07/18/2026" }).success).toBe(
      false
    );
    expect(CreateSlotAlertBodySchema.safeParse({ ...validBase, date: "2026-02-31" }).success).toBe(
      false
    );
  });

  it("rejects invalid phone numbers or invalid emails", () => {
    expect(CreateSlotAlertBodySchema.safeParse({ ...validBase, guestPhone: "123" }).success).toBe(
      false
    );
    expect(
      CreateSlotAlertBodySchema.safeParse({ ...validBase, guestEmail: "not-an-email" }).success
    ).toBe(false);
  });

  it("requires explicit notificationConsentAt ISO timestamp (#13626)", () => {
    const { notificationConsentAt: _omit, ...withoutConsent } = validBase;
    expect(CreateSlotAlertBodySchema.safeParse(withoutConsent).success).toBe(false);
    expect(
      CreateSlotAlertBodySchema.safeParse({ ...validBase, notificationConsentAt: "yes" }).success
    ).toBe(false);
    expect(
      CreateSlotAlertBodySchema.safeParse({
        ...validBase,
        notificationConsentAt: "2026-07-10T12:00:00.000Z",
      }).success
    ).toBe(true);
  });
});

describe("SlotAlertResponseSchema & ClaimSlotAlertResponseSchema", () => {
  it("validates a slot alert creation response", () => {
    const parsed = SlotAlertResponseSchema.safeParse({
      id: "alert-1",
      date: "2026-07-18",
      windowStartMin: 1080,
      windowEndMin: 1200,
      partySize: 4,
      status: "WAITING",
      createdAt: "2026-07-10T12:00:00.000Z",
    });
    expect(parsed.success).toBe(true);
  });

  it("validates a claim response with hold details and no guest PII", () => {
    const parsed = ClaimSlotAlertResponseSchema.safeParse({
      alertId: "alert-1",
      date: "2026-07-18",
      partySize: 4,
      expiresAt: "2026-07-10T12:15:00.000Z",
      sessionId: "sess-123",
      hold: {
        id: "hold-1",
        venueId: "venue-1",
        tableId: "table-1",
        date: "2026-07-18",
        startTime: "2026-07-18T19:00:00.000Z",
        endTime: "2026-07-18T21:00:00.000Z",
        partySize: 4,
        sessionId: "sess-123",
        expiresAt: "2026-07-10T12:15:00.000Z",
        createdAt: "2026-07-10T12:00:00.000Z",
      },
    });
    expect(parsed.success).toBe(true);
  });
});
