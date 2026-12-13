/**
 * A source link may only be a same-origin relative path ("/reservations/42") or
 * an https URL without credentials. Anything else (javascript:, data:, http:,
 * protocol-relative "//host", backslash tricks, embedded user:pass) is shown as
 * a plain chip, never a link.
 *
 * The href comes from model output, so it is treated as hostile. Browsers strip
 * tab, carriage return and newline from a URL before parsing it, so "/\t/evil.test"
 * becomes "//evil.test" and leaves the site. Control characters, whitespace and
 * backslashes are therefore rejected outright instead of being parsed around.
 */

/** Controls, space, DEL, C1 controls and backslash: none belong in a safe link. */
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARACTER = /[\u0000- \u007f-\u009f\\]/;

/** A host that cannot resolve; relative paths are resolved against it to prove they stay put. */
const PROBE_ORIGIN = "https://source-chip.invalid";

export function isSafeSourceHref(href: string | undefined): href is string {
  if (!href || UNSAFE_CHARACTER.test(href)) return false;
  try {
    if (href.startsWith("/")) {
      return !href.startsWith("//") && new URL(href, PROBE_ORIGIN).origin === PROBE_ORIGIN;
    }
    const url = new URL(href);
    return url.protocol === "https:" && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}
