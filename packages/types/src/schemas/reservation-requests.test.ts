import { describe, expect, it } from "vitest";
import {
  CreateVenueBodySchema,
  GUEST_EMAIL_MAX_LENGTH,
  GUEST_NAME_MAX_LENGTH,
  GUEST_NOTES_MAX_LENGTH,
  GUEST_PHONE_MAX_LENGTH,
  PublicDepositBodySchema,
  PublicHoldConfirmBodySchema,
  PublicReservationBodySchema,
  PublicWaitlistBodySchema,
  TONIGHT_NOTE_MAX_LENGTH,
  UpdateVenueBodySchema,
} from "./reservation-requests.js";
import {
  publicDepositBodyJsonSchema,
  publicHoldBodyJsonSchema,
  publicHoldConfirmBodyJsonSchema,
  publicReservationBodyJsonSchema,
  publicWaitlistBodyJsonSchema,
} from "./json-schema.js";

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

  it("rejects a public deposit guestName past the cap and accepts one at the cap", () => {
    expect(
      PublicDepositBodySchema.safeParse({
        reservationId: "res_1",
        guestName: "A".repeat(GUEST_NAME_MAX_LENGTH + 1),
      }).success
    ).toBe(false);
    expect(
      PublicDepositBodySchema.safeParse({
        reservationId: "res_1",
        guestName: "A".repeat(GUEST_NAME_MAX_LENGTH),
      }).success
    ).toBe(true);
  });

  it("rejects a public deposit guestEmail past the cap and accepts one at the cap", () => {
    expect(
      PublicDepositBodySchema.safeParse({
        reservationId: "res_1",
        guestEmail: emailOfLength(GUEST_EMAIL_MAX_LENGTH + 1),
      }).success
    ).toBe(false);
    expect(
      PublicDepositBodySchema.safeParse({
        reservationId: "res_1",
        guestEmail: emailOfLength(GUEST_EMAIL_MAX_LENGTH),
      }).success
    ).toBe(true);
  });

  it("rejects a waitlist guestName past the cap and accepts one at the cap", () => {
    expect(
      PublicWaitlistBodySchema.safeParse({
        venueId: "venue_1",
        partySize: 2,
        guestName: "A".repeat(GUEST_NAME_MAX_LENGTH + 1),
        guestPhone: "5555550100",
      }).success
    ).toBe(false);
    expect(
      PublicWaitlistBodySchema.safeParse({
        venueId: "venue_1",
        partySize: 2,
        guestName: "A".repeat(GUEST_NAME_MAX_LENGTH),
        guestPhone: "5555550100",
      }).success
    ).toBe(true);
  });

  it("rejects a waitlist guestPhone past the cap and accepts one at the cap", () => {
    expect(
      PublicWaitlistBodySchema.safeParse({
        venueId: "venue_1",
        partySize: 2,
        guestName: "Jane Doe",
        guestPhone: "1".repeat(GUEST_PHONE_MAX_LENGTH + 1),
      }).success
    ).toBe(false);
    expect(
      PublicWaitlistBodySchema.safeParse({
        venueId: "venue_1",
        partySize: 2,
        guestName: "Jane Doe",
        guestPhone: "1".repeat(GUEST_PHONE_MAX_LENGTH),
      }).success
    ).toBe(true);
  });
});

describe("every public body JSON schema caps its guest contact fields", () => {
  // Closes the class PR #12448 fixed for one instance (PublicReservationBodySchema's
  // notes field) and this PR fixes for two more (PublicDepositBodySchema,
  // PublicWaitlistBodySchema): a guest-contact field added to a public, unauthenticated
  // body schema with no length cap. Fails on the original defect — before this PR,
  // publicDepositBodyJsonSchema.guestEmail/guestName and
  // publicWaitlistBodyJsonSchema.guestName/guestPhone had no maxLength.
  const PUBLIC_BODY_JSON_SCHEMAS: Record<string, Record<string, unknown>> = {
    publicDepositBodyJsonSchema,
    publicHoldBodyJsonSchema,
    publicHoldConfirmBodyJsonSchema,
    publicReservationBodyJsonSchema,
    publicWaitlistBodyJsonSchema,
  };

  it("sets maxLength on every guestName/guestEmail/guestPhone property", () => {
    const unbounded: string[] = [];
    for (const [schemaName, jsonSchema] of Object.entries(PUBLIC_BODY_JSON_SCHEMAS)) {
      const properties = (jsonSchema.properties ?? {}) as Record<string, { maxLength?: number }>;
      for (const field of ["guestName", "guestEmail", "guestPhone"] as const) {
        const property = properties[field];
        if (property && typeof property.maxLength !== "number") {
          unbounded.push(`${schemaName}.${field}`);
        }
      }
    }
    expect(unbounded).toEqual([]);
  });
});

describe("venue booking length", () => {
  it.each([15, 480, 14, 481, 60.5, "90", false])("validates %j on all writes", (value) => {
    const settings = { defaultReservationDuration: value };
    const valid = value === 15 || value === 480;
    const venue = { name: "V", slug: "v", ianaTimezone: "America/Toronto", settings };
    expect(CreateVenueBodySchema.safeParse(venue).success).toBe(valid);
    expect(UpdateVenueBodySchema.safeParse({ settings }).success).toBe(valid);
    expect(UpdateVenueBodySchema.safeParse({ settingsPatch: settings }).success).toBe(valid);
  });

  it("preserves an explicit booking length clear", () => {
    const body = { settingsPatch: { defaultReservationDuration: null } };
    expect(UpdateVenueBodySchema.parse(body)).toEqual(body);
  });
});

describe("UpdateVenueBodySchema.settingsPatch", () => {
  it("accepts partial patches, explicit nulls, and unknown passthrough keys", () => {
    const parsed = UpdateVenueBodySchema.safeParse({
      settingsPatch: {
        tonightNote: null,
        maxPartySize: 8,
        pacingRules: null,
      },
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.settingsPatch).toEqual({
      tonightNote: null,
      maxPartySize: 8,
      pacingRules: null,
    });
  });

  it("enforces tonightNote max length and rejects settingsPatch: null", () => {
    expect(
      UpdateVenueBodySchema.safeParse({
        settingsPatch: { tonightNote: "x".repeat(TONIGHT_NOTE_MAX_LENGTH + 1) },
      }).success
    ).toBe(false);
    expect(UpdateVenueBodySchema.safeParse({ settingsPatch: null }).success).toBe(false);
  });

  it("rejects providing both settings (object or null) and settingsPatch", () => {
    expect(
      UpdateVenueBodySchema.safeParse({
        settings: { maxPartySize: 8 },
        settingsPatch: { tonightNote: "Hi" },
      }).success
    ).toBe(false);
    expect(
      UpdateVenueBodySchema.safeParse({
        settings: null,
        settingsPatch: { tonightNote: "Hi" },
      }).success
    ).toBe(false);
  });

  it("validates confirmationEmailEnabled and reminderEmailEnabled in settings and settingsPatch", () => {
    expect(
      UpdateVenueBodySchema.safeParse({
        settings: { confirmationEmailEnabled: false, reminderEmailEnabled: true },
      }).success
    ).toBe(true);
    expect(
      UpdateVenueBodySchema.safeParse({
        settings: { confirmationEmailEnabled: "false" },
      }).success
    ).toBe(false);
    expect(
      UpdateVenueBodySchema.safeParse({
        settings: { reminderEmailEnabled: "false" },
      }).success
    ).toBe(false);

    const patchParsed = UpdateVenueBodySchema.safeParse({
      settingsPatch: { confirmationEmailEnabled: false, reminderEmailEnabled: null },
    });
    expect(patchParsed.success).toBe(true);
    expect(patchParsed.data?.settingsPatch).toEqual({
      confirmationEmailEnabled: false,
      reminderEmailEnabled: null,
    });
    expect(
      UpdateVenueBodySchema.safeParse({
        settingsPatch: { confirmationEmailEnabled: "no" },
      }).success
    ).toBe(false);
    expect(
      UpdateVenueBodySchema.safeParse({
        settingsPatch: { reminderEmailEnabled: 0 },
      }).success
    ).toBe(false);
  });

  it("validates postVisitEmailEnabled as a boolean in settings and settingsPatch (#14092)", () => {
    for (const body of [
      { settings: { postVisitEmailEnabled: true } },
      { settingsPatch: { postVisitEmailEnabled: false } },
      { settingsPatch: { postVisitEmailEnabled: null } },
    ]) {
      expect(UpdateVenueBodySchema.safeParse(body).success).toBe(true);
    }
    for (const body of [
      { settings: { postVisitEmailEnabled: "true" } },
      { settings: { postVisitEmailEnabled: null } },
      { settingsPatch: { postVisitEmailEnabled: "false" } },
      { settingsPatch: { postVisitEmailEnabled: 1 } },
    ]) {
      expect(UpdateVenueBodySchema.safeParse(body).success).toBe(false);
    }
  });
});
