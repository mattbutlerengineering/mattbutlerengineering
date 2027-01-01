import { describe, it, expect } from "vitest";
import { CreateSlotAlertBodySchema } from "./slot-alert.js";
import { EventRequestBodySchema } from "./event-request.js";

const SLOT_ALERT_VALID = {
  date: "2026-07-18",
  windowStartMin: 18 * 60,
  windowEndMin: 20 * 60,
  partySize: 4,
  guestName: "Alex Rivera",
  notificationConsentAt: "2026-07-10T12:00:00.000Z",
};

const EVENT_REQUEST_VALID = {
  guestName: "Ada Lovelace",
  guestEmail: "ada@example.com",
  partySize: 24,
  requestedDate: "2027-03-14",
};

/**
 * Closes the class behind the `EventRequestBodySchema.guestPhone` gap: a public route that
 * validates its body with a bare `Schema.safeParse()` call (no route-level phone-format check of
 * its own — see `services/reservations/src/routes/public-guest-phone-format-guard.test.ts`'s map)
 * relies entirely on the schema to reject a malformed `guestPhone`. `EventRequestBodySchema` was
 * missing that refine, so a malformed number reached storage and the owner notification email
 * unchecked. A fixed list here, like that map, not a scan over every `guestPhone` occurrence:
 * several schemas (`waitlist.ts`, `reservation-requests.ts`) declare a `guestPhone` field that a
 * route-level check validates instead, so listing every schema with the field would assert
 * something untrue of those.
 */
describe("a schema its route validates via a direct safeParse rejects a malformed guestPhone", () => {
  it.each([
    ["CreateSlotAlertBodySchema", CreateSlotAlertBodySchema, SLOT_ALERT_VALID] as const,
    ["EventRequestBodySchema", EventRequestBodySchema, EVENT_REQUEST_VALID] as const,
  ])("%s rejects it", (_name, schema, valid) => {
    expect(schema.safeParse({ ...valid, guestPhone: "call me" }).success).toBe(false);
  });
});
