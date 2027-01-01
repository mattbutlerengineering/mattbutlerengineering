import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Closes the class behind #14000: a public, unauthenticated route whose body schema accepts a
 * guest-submitted `guestPhone` with only a length cap (no format check, unlike `guestEmail`'s
 * `z.email()`) must refuse a malformed one itself, in the handler, before it reaches storage or
 * SMS delivery. #14000 fixed `public-holds.ts`'s hold-confirm; this fixes the same gap in
 * `public-reservations.ts`'s sibling create-from-hold route (same PR) but nothing stopped a third
 * route from reintroducing it. Each entry names the call this scan requires in that file; a route
 * added to the map with none of its listed calls fails below. Deliberately a fixed map, not a
 * scan for every `guestPhone` occurrence: `public-deposits.ts` also takes a `guestPhone` field,
 * but never stores or forwards it (confirmed by reading its handler), so it is not listed.
 */
const routesDir = join(dirname(fileURLToPath(import.meta.url)));

const ROUTES_REQUIRING_PHONE_FORMAT_CHECK: Readonly<Record<string, readonly string[]>> = {
  "public-holds.ts": ["invalidGuestPhoneReason("],
  "public-reservations.ts": ["invalidGuestPhoneReason("],
  "public-waitlist.ts": ["validatePhone("],
  "public-time-waitlist.ts": ["validatePhone("],
  // Validates via `CreateSlotAlertBodySchema.safeParse`, whose `.refine(isValidGuestPhone, ...)`
  // only runs because this route calls `.safeParse` on the Zod schema directly (unlike the
  // JSON-Schema-only routes above, where a Zod `.refine()` would be silently unenforced).
  "public-slot-alerts.ts": ["CreateSlotAlertBodySchema.safeParse("],
  // Same shape as public-slot-alerts.ts: validates via `EventRequestBodySchema.safeParse`, whose
  // `guestPhone` field carries its own `.refine(isValidGuestPhone, ...)`. This route was missing
  // from this map, so a malformed phone reached storage and the owner notification email unchecked.
  "public-event-requests.ts": ["EventRequestBodySchema.safeParse("],
};

describe("every public route that accepts a guest-submitted phone number validates its format", () => {
  it("found at least one route to check", () => {
    expect(Object.keys(ROUTES_REQUIRING_PHONE_FORMAT_CHECK).length).toBeGreaterThan(0);
  });

  it("calls a known phone-format check in every listed route file", () => {
    const missing: string[] = [];
    for (const [file, requiredCalls] of Object.entries(ROUTES_REQUIRING_PHONE_FORMAT_CHECK)) {
      const source = readFileSync(join(routesDir, file), "utf-8");
      if (!requiredCalls.some((call) => source.includes(call))) {
        missing.push(`${file}: expected one of ${requiredCalls.join(", ")}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
