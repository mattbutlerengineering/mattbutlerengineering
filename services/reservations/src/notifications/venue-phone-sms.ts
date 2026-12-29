import type { CountryCode } from "libphonenumber-js";
import { normalizeGuestPhone } from "../services/guest-phone.js";
import { getCurrentVenueId } from "../services/venue-context-store.js";
import type { SmsPort } from "./sms-port.js";

/**
 * Texts go to the number with the venue's country code added (#14721), by the rules of
 * `normalizeGuestPhone`. The venue is the one in the current venue context; a send outside
 * any context, for a venue with no country, or when the lookup fails keeps the number as typed.
 * Stored numbers and what staff see are untouched: only the recipient of the text changes.
 */
export function withVenuePhoneCountry(
  inner: SmsPort,
  resolveCountry: (venueId: string) => Promise<CountryCode | null>
): SmsPort {
  const dial = async (phone: string): Promise<string> => {
    const venueId = getCurrentVenueId();
    if (!venueId) return phone;
    try {
      return normalizeGuestPhone(phone, await resolveCountry(venueId)) ?? phone;
    } catch {
      return phone;
    }
  };
  const viaGuestPhone =
    <I extends { guestPhone: string }, R>(send: (input: I) => Promise<R>) =>
    async (input: I): Promise<R> =>
      send({ ...input, guestPhone: await dial(input.guestPhone) });
  const viaTo =
    <I extends { to: string }, R>(send: (input: I) => Promise<R>) =>
    async (input: I): Promise<R> =>
      send({ ...input, to: await dial(input.to) });

  return {
    sendClosureNotice: viaTo((i) => inner.sendClosureNotice(i)),
    sendBookingReminder: viaGuestPhone((i) => inner.sendBookingReminder(i)),
    sendWaitlistUpdate: viaGuestPhone((i) => inner.sendWaitlistUpdate(i)),
    sendWinbackMessage: viaGuestPhone((i) => inner.sendWinbackMessage(i)),
    sendWaitlistAdded: viaGuestPhone((i) => inner.sendWaitlistAdded(i)),
    sendWaitlistPositionUpdate: viaGuestPhone((i) => inner.sendWaitlistPositionUpdate(i)),
    sendWaitlistTableReady: viaGuestPhone((i) => inner.sendWaitlistTableReady(i)),
    ...(inner.sendTimeUpgradeNotice
      ? { sendTimeUpgradeNotice: viaTo((i) => inner.sendTimeUpgradeNotice!(i)) }
      : {}),
    ...(inner.sendTimeWaitlistOffer
      ? { sendTimeWaitlistOffer: viaGuestPhone((i) => inner.sendTimeWaitlistOffer!(i)) }
      : {}),
  };
}
