const PLAIN_POSITIVE_INTEGER = /^[1-9]\d*$/;

/**
 * Shared by the preset-buttons + "Other" numeric input pattern (NewReservationDialog,
 * WalkInDialog, WaitlistPage): parses the typed "Other" party size, or null when it isn't a
 * plain positive integer. A bare `Number()` check also accepts scientific notation ("1e2") and
 * hex literals ("0x10") as integers, silently turning a typo into a much larger party size.
 */
export function parseOtherPartySize(otherPartySize: string): number | null {
  return PLAIN_POSITIVE_INTEGER.test(otherPartySize) ? Number(otherPartySize) : null;
}

/**
 * Is the typed "Other" party size a usable integer? An empty field means a preset button is in
 * use, which is valid.
 */
export function isOtherPartySizeInvalid(otherPartySize: string): boolean {
  return otherPartySize !== "" && parseOtherPartySize(otherPartySize) === null;
}
