/**
 * A source link may only be a same-origin relative path ("/reservations/42") or
 * an https URL. Anything else (javascript:, data:, http:, protocol-relative
 * "//host", backslash tricks) is shown as a plain chip, never a link.
 */
export function isSafeSourceHref(href: string | undefined): href is string {
  if (!href) return false;
  if (href.startsWith("/")) return !href.startsWith("//") && !href.startsWith("/\\");
  try {
    return new URL(href).protocol === "https:";
  } catch {
    return false;
  }
}
