/**
 * Whether a booking was made with the guest profile's own email. A booking can be linked to a
 * profile by another contact, so the profile's saved card and marketing preference follow the
 * email, not the link. Fails closed when either email is absent.
 */
export function isProfileEmail(
  profileEmail: string | null | undefined,
  bookingEmail: string | null | undefined
): boolean {
  return !!profileEmail && profileEmail.toLowerCase() === bookingEmail?.toLowerCase();
}
