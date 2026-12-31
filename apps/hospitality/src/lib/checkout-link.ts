/**
 * The capability tokens of a hosted checkout link (#13694, #13902): the hold's session id and,
 * from an agent's link, the signed guest token. They arrive in the URL fragment and are kept in
 * sessionStorage so a reload still works once the fragment is stripped.
 */
const SESSION_PREFIX = "mbe:checkout-session:";
const GUEST_PREFIX = "mbe:checkout-guest:";
const AMOUNT_PREFIX = "mbe:checkout-amount:";
const CONFIRMED_PREFIX = "mbe:checkout-confirmed:";

export interface CheckoutCredentials {
  sessionId: string | null;
  guestToken: string | null;
}

export function readCheckoutFragment(hash: string): CheckoutCredentials {
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  return {
    sessionId: params.get("session")?.trim() || null,
    // An empty value is kept: the server refuses it, rather than booking with no guest.
    guestToken: params.get("guest"),
  };
}

function tryStorage<T>(action: (storage: Storage) => T, fallback: T): T {
  try {
    return action(window.sessionStorage);
  } catch {
    return fallback;
  }
}

export function readStoredCheckout(holdId: string): CheckoutCredentials {
  return tryStorage(
    (storage) => ({
      sessionId: storage.getItem(`${SESSION_PREFIX}${holdId}`),
      guestToken: storage.getItem(`${GUEST_PREFIX}${holdId}`),
    }),
    { sessionId: null, guestToken: null }
  );
}

/**
 * The guest token is written first, so a reload can never find the session without it and
 * book with no guest.
 */
export function storeCheckout(holdId: string, sessionId: string, guestToken: string | null): void {
  tryStorage((storage) => {
    if (guestToken === null) storage.removeItem(`${GUEST_PREFIX}${holdId}`);
    else storage.setItem(`${GUEST_PREFIX}${holdId}`, guestToken);
    storage.setItem(`${SESSION_PREFIX}${holdId}`, sessionId);
  }, undefined);
}

export function clearStoredCheckout(holdId: string): void {
  tryStorage((storage) => {
    storage.removeItem(`${SESSION_PREFIX}${holdId}`);
    storage.removeItem(`${GUEST_PREFIX}${holdId}`);
    storage.removeItem(`${AMOUNT_PREFIX}${holdId}`);
  }, undefined);
}

/** Remembers what the server asked the guest to authorise: after a reload it does not say again (#15467). */
export function storeCheckoutAmount(holdId: string, amountCents: number): void {
  tryStorage(
    (storage) => storage.setItem(`${AMOUNT_PREFIX}${holdId}`, String(amountCents)),
    undefined
  );
}

export function readCheckoutAmount(holdId: string): number | null {
  const stored = tryStorage((storage) => storage.getItem(`${AMOUNT_PREFIX}${holdId}`), null);
  const cents = Number(stored);
  return Number.isInteger(cents) && cents > 0 ? cents : null;
}

/** Remembers that this hold became a booking, so a reload says so instead of "link incomplete" (#15457). */
export function markCheckoutConfirmed(holdId: string): void {
  tryStorage((storage) => storage.setItem(`${CONFIRMED_PREFIX}${holdId}`, "1"), undefined);
}

export function wasCheckoutConfirmed(holdId: string): boolean {
  return tryStorage((storage) => storage.getItem(`${CONFIRMED_PREFIX}${holdId}`) === "1", false);
}
