import { useState, useCallback } from "react";

/* ── Types ───────────────────────────────────── */

export interface CookiePreferences {
  readonly essential: true;
  readonly functional: boolean;
  readonly marketing: boolean;
}

interface ConsentState {
  readonly consented: boolean;
  readonly preferences: CookiePreferences;
}

const STORAGE_KEY = "rialto-cookie-consent";

export const DEFAULT_PREFERENCES: CookiePreferences = {
  essential: true,
  functional: false,
  marketing: false,
};

const ALL_ACCEPTED: CookiePreferences = {
  essential: true,
  functional: true,
  marketing: true,
};

/* ── Helpers ─────────────────────────────────── */

function readStoredConsent(): ConsentState {
  if (typeof window === "undefined") {
    return { consented: false, preferences: DEFAULT_PREFERENCES };
  }
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) {
      return { consented: false, preferences: DEFAULT_PREFERENCES };
    }
    const parsed = JSON.parse(stored) as {
      consented?: unknown;
      preferences?: Record<string, unknown>;
    } | null;
    if (!parsed || typeof parsed !== "object") {
      return { consented: false, preferences: DEFAULT_PREFERENCES };
    }
    // Pick known keys explicitly rather than spreading the stored object: a
    // value saved before the analytics toggle was removed still carries an
    // `analytics` key, and it must be dropped on read — no crash, no
    // write-back; it evaporates on the visitor's next save.
    return {
      consented: Boolean(parsed.consented),
      preferences: {
        essential: true,
        functional: Boolean(parsed.preferences?.functional),
        marketing: Boolean(parsed.preferences?.marketing),
      },
    };
  } catch {
    return { consented: false, preferences: DEFAULT_PREFERENCES };
  }
}

function persistConsent(state: ConsentState): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

function clearStoredConsent(): boolean {
  try {
    localStorage.removeItem(STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/* ── Hook ────────────────────────────────────── */

export function useCookieConsent() {
  const [state, setState] = useState<ConsentState>(readStoredConsent);

  const acceptAll = useCallback(() => {
    const next: ConsentState = { consented: true, preferences: ALL_ACCEPTED };
    persistConsent(next);
    setState(next);
  }, []);

  const rejectAll = useCallback(() => {
    const next: ConsentState = {
      consented: true,
      preferences: DEFAULT_PREFERENCES,
    };
    persistConsent(next);
    setState(next);
  }, []);

  const savePreferences = useCallback((prefs: Omit<CookiePreferences, "essential">) => {
    const next: ConsentState = {
      consented: true,
      preferences: { ...prefs, essential: true },
    };
    persistConsent(next);
    setState(next);
  }, []);

  const reset = useCallback(() => {
    clearStoredConsent();
    setState({ consented: false, preferences: DEFAULT_PREFERENCES });
  }, []);

  return {
    consented: state.consented,
    preferences: state.preferences,
    acceptAll,
    rejectAll,
    savePreferences,
    reset,
  } as const;
}
