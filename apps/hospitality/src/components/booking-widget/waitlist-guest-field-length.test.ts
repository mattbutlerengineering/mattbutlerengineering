import { describe, it, expect } from "vitest";
import {
  GUEST_NAME_MAX_LENGTH,
  GUEST_PHONE_MAX_LENGTH,
  PublicWaitlistBodySchema,
  TIME_WAITLIST_GUEST_NAME_MAX_LENGTH,
  TIME_WAITLIST_GUEST_PHONE_MAX_LENGTH,
  TimeWaitlistJoinRequestSchema,
} from "@mbe/types";

// The walk-in and time-based waitlist join forms cap their name/phone inputs at these
// lengths (WaitlistJoinView.tsx, TimeWaitlistJoinView.tsx) so a guest cannot type past what
// the server accepts and get a confusing failure only after submitting (same class as the
// guestEmail/guestPhone-format checks pinned by guest-email.test.ts and
// scripts/__tests__/guest-phone-single-source.test.mjs, #9996). This test pins the caps the
// UI imports to what each route's own schema actually enforces, so a schema change that
// outpaces the constant fails here instead of only surfacing as a guest-visible 400.

const VALID_WAITLIST_BASE = { venueId: "venue-1", partySize: 2, guestPhone: "555-1234567" };
const VALID_TIME_WAITLIST_BASE = {
  serviceDate: "2026-12-20",
  requestedTime: "19:00",
  partySize: 2,
  guestPhone: "555-1234567",
};

describe("waitlist guest field length caps match their server schema", () => {
  it("PublicWaitlistBodySchema accepts guestName at GUEST_NAME_MAX_LENGTH and rejects one longer", () => {
    expect(
      PublicWaitlistBodySchema.safeParse({
        ...VALID_WAITLIST_BASE,
        guestName: "a".repeat(GUEST_NAME_MAX_LENGTH),
      }).success
    ).toBe(true);
    expect(
      PublicWaitlistBodySchema.safeParse({
        ...VALID_WAITLIST_BASE,
        guestName: "a".repeat(GUEST_NAME_MAX_LENGTH + 1),
      }).success
    ).toBe(false);
  });

  it("PublicWaitlistBodySchema accepts guestPhone at GUEST_PHONE_MAX_LENGTH and rejects one longer", () => {
    expect(
      PublicWaitlistBodySchema.safeParse({
        ...VALID_WAITLIST_BASE,
        guestName: "Jane Doe",
        guestPhone: "1".repeat(GUEST_PHONE_MAX_LENGTH),
      }).success
    ).toBe(true);
    expect(
      PublicWaitlistBodySchema.safeParse({
        ...VALID_WAITLIST_BASE,
        guestName: "Jane Doe",
        guestPhone: "1".repeat(GUEST_PHONE_MAX_LENGTH + 1),
      }).success
    ).toBe(false);
  });

  it("TimeWaitlistJoinRequestSchema accepts guestName at TIME_WAITLIST_GUEST_NAME_MAX_LENGTH and rejects one longer", () => {
    expect(
      TimeWaitlistJoinRequestSchema.safeParse({
        ...VALID_TIME_WAITLIST_BASE,
        guestName: "a".repeat(TIME_WAITLIST_GUEST_NAME_MAX_LENGTH),
      }).success
    ).toBe(true);
    expect(
      TimeWaitlistJoinRequestSchema.safeParse({
        ...VALID_TIME_WAITLIST_BASE,
        guestName: "a".repeat(TIME_WAITLIST_GUEST_NAME_MAX_LENGTH + 1),
      }).success
    ).toBe(false);
  });

  it("TimeWaitlistJoinRequestSchema accepts guestPhone at TIME_WAITLIST_GUEST_PHONE_MAX_LENGTH and rejects one longer", () => {
    expect(
      TimeWaitlistJoinRequestSchema.safeParse({
        ...VALID_TIME_WAITLIST_BASE,
        guestName: "Jane Doe",
        guestPhone: "1".repeat(TIME_WAITLIST_GUEST_PHONE_MAX_LENGTH),
      }).success
    ).toBe(true);
    expect(
      TimeWaitlistJoinRequestSchema.safeParse({
        ...VALID_TIME_WAITLIST_BASE,
        guestName: "Jane Doe",
        guestPhone: "1".repeat(TIME_WAITLIST_GUEST_PHONE_MAX_LENGTH + 1),
      }).success
    ).toBe(false);
  });
});
