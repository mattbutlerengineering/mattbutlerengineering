/**
 * One stored shape per phone number, so "+15551234567" and "(555) 123-4567"
 * reach the same guest profile (#14279). Digits only, with a leading `+`
 * kept for numbers typed with one.
 */
export function normalizeGuestPhone(phone: string | undefined | null): string | null {
  const trimmed = phone?.trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;
  return trimmed.startsWith("+") ? `+${digits}` : digits;
}
