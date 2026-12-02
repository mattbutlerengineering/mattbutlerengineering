/**
 * Pure validation helpers for the auth demo pages.
 * Everything here is demo-grade by design — no network, no real verification.
 *
 * The booking wizard and the settings example call `isValidEmail` as well,
 * so every showcase form that checks an address stays on this one rule.
 */

/** Number of digits in the demo authenticator code. */
export const MFA_CODE_LENGTH = 6;

/**
 * The one code the demo rejects, so the error state is demonstrable.
 * Every other complete numeric code verifies successfully.
 */
export const MFA_REJECT_CODE = "000000";

/**
 * Characters the HTML valid-email-address grammar allows in the local part:
 * RFC 5322 `atext`, plus `.`.
 */
const EMAIL_LOCAL_PART = "[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+";

/**
 * One DNS label: 1–63 characters, alphanumeric at both ends, hyphens only
 * in the middle. Matches the HTML `label` production.
 */
const EMAIL_DNS_LABEL = "[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?";

/**
 * Pragmatic email shape check for inline form feedback.
 *
 * Follows the HTML valid-email-address grammar and additionally requires a
 * dot in the domain, so a bare host like "ada@example" stays invalid. The
 * HTML production allows that host (`*` on the extra labels); this check
 * uses `+` so the existing "missing domain dot" rule holds. Intentionally
 * not RFC 5322 — a demo form wants honest, predictable feedback, and
 * characters outside that grammar, including angle brackets, are rejected.
 */
const HTML_EMAIL_WITH_DOTTED_DOMAIN = new RegExp(
  `^${EMAIL_LOCAL_PART}@${EMAIL_DNS_LABEL}(?:\\.${EMAIL_DNS_LABEL})+$`
);

export function isValidEmail(email: string): boolean {
  return HTML_EMAIL_WITH_DOTTED_DOMAIN.test(email);
}

/** True when the code is complete, numeric, and not the demo reject code. */
export function isAcceptedMfaCode(code: string): boolean {
  return new RegExp(`^\\d{${MFA_CODE_LENGTH}}$`).test(code) && code !== MFA_REJECT_CODE;
}
