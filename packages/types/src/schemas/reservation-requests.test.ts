import { describe, expect, it } from "vitest";
import {
  GUEST_EMAIL_MAX_LENGTH,
  GUEST_NAME_MAX_LENGTH,
  GUEST_NOTES_MAX_LENGTH,
  GUEST_PHONE_MAX_LENGTH,
  PublicHoldConfirmBodySchema,
  PublicReservationBodySchema,
} from "./reservation-requests.js";
import { publicHoldConfirmBodyJsonSchema, publicReservationBodyJsonSchema } from "./json-schema.js";

const reservation = {
  holdId: "hold_1",
  guestName: "Jane Doe",
  guestEmail: "jane@example.com",
};

function guestNameMaxLength(schema: Record<string, unknown>): number | undefined {
  const properties = schema.properties as Record<string, { maxLength?: number }>;
  return properties.guestName?.maxLength;
}

/** A syntactically valid email of exactly `length` characters. */
function emailOfLength(length: number): string {
  const domain = "@example.com";
  return "a".repeat(length - domain.length) + domain;
}

describe("public guest name length", () => {
  it("shares one cap with the confirmation card", () => {
    expect(GUEST_NAME_MAX_LENGTH).toBe(200);
  });

  it("rejects a public reservation name past the cap and accepts one at the cap", () => {
    expect(
      PublicReservationBodySchema.safeParse({
        ...reservation,
        guestName: "A".repeat(GUEST_NAME_MAX_LENGTH + 1),
      }).success
    ).toBe(false);
    expect(
      PublicReservationBodySchema.safeParse({
        ...reservation,
        guestName: "A".repeat(GUEST_NAME_MAX_LENGTH),
      }).success
    ).toBe(true);
  });

  it("still rejects an empty public reservation name and a malformed email", () => {
    expect(PublicReservationBodySchema.safeParse({ ...reservation, guestName: "" }).success).toBe(
      false
    );
    expect(
      PublicReservationBodySchema.safeParse({ ...reservation, guestEmail: "not-an-email" }).success
    ).toBe(false);
  });

  it("rejects a public hold-confirm name past the cap and accepts one at the cap", () => {
    expect(
      PublicHoldConfirmBodySchema.safeParse({
        guestName: "A".repeat(GUEST_NAME_MAX_LENGTH + 1),
        guestEmail: "jane@example.com",
      }).success
    ).toBe(false);
    expect(
      PublicHoldConfirmBodySchema.safeParse({
        guestName: "A".repeat(GUEST_NAME_MAX_LENGTH),
        guestEmail: "jane@example.com",
      }).success
    ).toBe(true);
  });

  it("still accepts a hold confirm with no name (the field stays optional)", () => {
    expect(PublicHoldConfirmBodySchema.safeParse({ guestEmail: "jane@example.com" }).success).toBe(
      true
    );
  });

  it("publishes the cap on both Fastify request schemas", () => {
    expect(guestNameMaxLength(publicReservationBodyJsonSchema)).toBe(GUEST_NAME_MAX_LENGTH);
    expect(guestNameMaxLength(publicHoldConfirmBodyJsonSchema)).toBe(GUEST_NAME_MAX_LENGTH);
  });
});

describe("public contact and notes field caps", () => {
  it("rejects a hold-confirm guestEmail past the cap and accepts one at the cap", () => {
    expect(
      PublicHoldConfirmBodySchema.safeParse({
        guestEmail: emailOfLength(GUEST_EMAIL_MAX_LENGTH + 1),
      }).success
    ).toBe(false);
    expect(
      PublicHoldConfirmBodySchema.safeParse({
        guestEmail: emailOfLength(GUEST_EMAIL_MAX_LENGTH),
      }).success
    ).toBe(true);
  });

  it("rejects a hold-confirm guestPhone past the cap and accepts one at the cap", () => {
    expect(
      PublicHoldConfirmBodySchema.safeParse({
        guestPhone: "1".repeat(GUEST_PHONE_MAX_LENGTH + 1),
      }).success
    ).toBe(false);
    expect(
      PublicHoldConfirmBodySchema.safeParse({
        guestPhone: "1".repeat(GUEST_PHONE_MAX_LENGTH),
      }).success
    ).toBe(true);
  });

  it("rejects hold-confirm notes past the cap and accepts notes at the cap", () => {
    expect(
      PublicHoldConfirmBodySchema.safeParse({
        notes: "x".repeat(GUEST_NOTES_MAX_LENGTH + 1),
      }).success
    ).toBe(false);
    expect(
      PublicHoldConfirmBodySchema.safeParse({
        notes: "x".repeat(GUEST_NOTES_MAX_LENGTH),
      }).success
    ).toBe(true);
  });

  it("rejects a public reservation guestEmail past the cap and accepts one at the cap", () => {
    expect(
      PublicReservationBodySchema.safeParse({
        ...reservation,
        guestEmail: emailOfLength(GUEST_EMAIL_MAX_LENGTH + 1),
      }).success
    ).toBe(false);
    expect(
      PublicReservationBodySchema.safeParse({
        ...reservation,
        guestEmail: emailOfLength(GUEST_EMAIL_MAX_LENGTH),
      }).success
    ).toBe(true);
  });

  it("rejects a public reservation guestPhone past the cap and accepts one at the cap", () => {
    expect(
      PublicReservationBodySchema.safeParse({
        ...reservation,
        guestPhone: "1".repeat(GUEST_PHONE_MAX_LENGTH + 1),
      }).success
    ).toBe(false);
    expect(
      PublicReservationBodySchema.safeParse({
        ...reservation,
        guestPhone: "1".repeat(GUEST_PHONE_MAX_LENGTH),
      }).success
    ).toBe(true);
  });
});
