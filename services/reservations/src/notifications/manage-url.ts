/** Path of the guest manage page on the web origin (MANAGE_BASE_URL). */
export const MANAGE_PATH = "/hospitality/reservations/manage";

/**
 * Path of the guest manage page on eat-sheet.com, which serves hospitality
 * at its root rather than under a `/hospitality` basename (#7709, #7892) —
 * mirrors apps/hospitality/src/lib/host-brand.ts's basename split.
 */
const EAT_SHEET_MANAGE_PATH = "/reservations/manage";

const EAT_SHEET_HOSTNAMES: ReadonlySet<string> = new Set(["eat-sheet.com", "www.eat-sheet.com"]);

/** The manage path for a given web origin — eat-sheet.com's root-served path, else the default. */
function managePathFor(origin: string): string {
  try {
    return EAT_SHEET_HOSTNAMES.has(new URL(origin).hostname.toLowerCase())
      ? EAT_SHEET_MANAGE_PATH
      : MANAGE_PATH;
  } catch {
    return MANAGE_PATH;
  }
}

/**
 * The Regulars Club member link (#9626): the venue's public booking widget with the signed
 * member token as `member`. eat-sheet.com serves hospitality at its root, everything else
 * under `/hospitality`, as for the manage link.
 */
export function buildMemberUrl(baseUrl: string, venueSlug: string, token: string): string {
  const origin = baseUrl.replace(/\/+$/, "");
  const prefix = managePathFor(origin) === EAT_SHEET_MANAGE_PATH ? "" : "/hospitality";
  return `${origin}${prefix}/book/${encodeURIComponent(venueSlug)}?member=${encodeURIComponent(token)}`;
}

/**
 * Claim link for a time-based waitlist offer (ADR-042, #10480): the venue's public booking
 * widget with `waitlistClaim`. Mirrors {@link buildMemberUrl}'s `/hospitality` vs root split.
 */
export function buildTimeWaitlistClaimUrl(
  baseUrl: string,
  venueSlug: string,
  claimToken: string
): string {
  const origin = baseUrl.replace(/\/+$/, "");
  const prefix = managePathFor(origin) === EAT_SHEET_MANAGE_PATH ? "" : "/hospitality";
  return `${origin}${prefix}/book/${encodeURIComponent(venueSlug)}?waitlistClaim=${encodeURIComponent(claimToken)}`;
}

/**
 * Direct venue booking link (`/v/:slug`) for post-visit "Book again" and win-back
 * messages (#12879), optionally carrying `?src=<channel>` for attribution.
 * Mirrors {@link buildMemberUrl}'s `/hospitality` vs root split.
 */
export function buildVenueBookUrl(baseUrl: string, venueSlug: string, source?: string): string {
  const origin = baseUrl.replace(/\/+$/, "");
  const prefix = managePathFor(origin) === EAT_SHEET_MANAGE_PATH ? "" : "/hospitality";
  const srcParam = source ? `?src=${encodeURIComponent(source)}` : "";
  return `${origin}${prefix}/v/${encodeURIComponent(venueSlug)}${srcParam}`;
}

/**
 * Claim link for a cancellation backfill slot alert (#12877): the venue's short booking page
 * (`/v/:venueSlug?claim=<token>`). Mirrors {@link buildMemberUrl}'s `/hospitality` vs root split.
 */
export function buildSlotAlertClaimUrl(
  baseUrl: string,
  venueSlug: string,
  claimToken: string
): string {
  const origin = baseUrl.replace(/\/+$/, "");
  const prefix = managePathFor(origin) === EAT_SHEET_MANAGE_PATH ? "" : "/hospitality";
  return `${origin}${prefix}/v/${encodeURIComponent(venueSlug)}?claim=${encodeURIComponent(claimToken)}`;
}

/**
 * Private post-visit feedback page (#14091): `/feedback/:token`.
 * Mirrors {@link buildMemberUrl}'s `/hospitality` vs root split.
 */
export function buildFeedbackUrl(baseUrl: string, token: string): string {
  const origin = baseUrl.replace(/\/+$/, "");
  const prefix = managePathFor(origin) === EAT_SHEET_MANAGE_PATH ? "" : "/hospitality";
  return `${origin}${prefix}/feedback/${encodeURIComponent(token)}`;
}

/**
 * The only place a guest manage link is built. `baseUrl` is the web origin
 * (MANAGE_BASE_URL, or eat-sheet.com's own origin for a booking made there);
 * `rebook` is an optional slot id for one-tap rebooking.
 */
export function buildManageUrl(baseUrl: string, token: string, rebook?: string): string {
  const origin = baseUrl.replace(/\/+$/, "");
  const rebookParam = rebook === undefined ? "" : `&rebook=${encodeURIComponent(rebook)}`;
  return `${origin}${managePathFor(origin)}?token=${encodeURIComponent(token)}${rebookParam}`;
}
