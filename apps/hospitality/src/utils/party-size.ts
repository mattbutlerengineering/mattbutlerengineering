/**
 * Shared by the preset-buttons + "Other" numeric input pattern (NewReservationDialog,
 * WalkInDialog, WaitlistPage): is the typed "Other" party size a usable integer? An empty
 * field means a preset button is in use, which is valid.
 */
export function isOtherPartySizeInvalid(otherPartySize: string): boolean {
  return (
    otherPartySize !== "" &&
    !(Number.isInteger(Number(otherPartySize)) && Number(otherPartySize) >= 1)
  );
}
