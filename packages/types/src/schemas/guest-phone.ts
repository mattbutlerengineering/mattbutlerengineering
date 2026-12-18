/**
 * True when `value`'s digits (formatting characters ignored) meet the guest-phone
 * minimum length the reservations API enforces (`validatePhone` in
 * services/reservations/src/services/waitlist-notifier.ts). Accepts E.164,
 * 10-digit US, or formatted numbers (dashes/spaces/parens).
 *
 * The one implementation: every client-side phone check (booking widget, waitlist
 * page, host-stand text-eligibility, the Add Guest and guest-drawer forms) delegates
 * here instead of re-declaring the digit-count rule, so none of them can drift from
 * the server's own check (pinned by `scripts/__tests__/guest-phone-single-source.test.mjs`).
 */
export function isValidGuestPhone(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 7;
}
