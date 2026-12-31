/**
 * Whether someone signed out on this browser and nobody has signed in since (#15201). Several
 * people share a computer at a venue, so the next sign-in asks for credentials even when the
 * identity provider still has the last person's session.
 */
const KEY = "mbe-auth-signed-out";

/** A storage refusal never throws: with it full, signing out matters more than asking again next time. */
export function markSignedOut(): void {
  try {
    window.localStorage.setItem(KEY, "1");
  } catch (error) {
    if (!(error instanceof Error)) throw error;
  }
}

export function clearSignedOut(): void {
  window.localStorage.removeItem(KEY);
}

export function wasSignedOut(): boolean {
  return window.localStorage.getItem(KEY) !== null;
}
