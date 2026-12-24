import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useCookieConsent, DEFAULT_PREFERENCES } from "./useCookieConsent.js";

const STORAGE_KEY = "rialto-cookie-consent";

describe("useCookieConsent", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("returns default state when no consent stored", () => {
    const { result } = renderHook(() => useCookieConsent());

    expect(result.current.consented).toBe(false);
    expect(result.current.preferences).toEqual(DEFAULT_PREFERENCES);
  });

  it("acceptAll sets all preferences to true and marks consented", () => {
    const { result } = renderHook(() => useCookieConsent());

    act(() => {
      result.current.acceptAll();
    });

    expect(result.current.consented).toBe(true);
    expect(result.current.preferences).toEqual({
      essential: true,
      functional: true,
      marketing: true,
    });
  });

  it("acceptAll persists to localStorage", () => {
    const { result } = renderHook(() => useCookieConsent());

    act(() => {
      result.current.acceptAll();
    });

    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
    expect(stored.consented).toBe(true);
    expect(stored.preferences.functional).toBe(true);
  });

  it("rejectAll sets only essential to true and marks consented", () => {
    const { result } = renderHook(() => useCookieConsent());

    act(() => {
      result.current.rejectAll();
    });

    expect(result.current.consented).toBe(true);
    expect(result.current.preferences).toEqual({
      essential: true,
      functional: false,
      marketing: false,
    });
  });

  it("savePreferences saves custom choices with essential always true", () => {
    const { result } = renderHook(() => useCookieConsent());

    act(() => {
      result.current.savePreferences({
        functional: false,
        marketing: true,
      });
    });

    expect(result.current.consented).toBe(true);
    expect(result.current.preferences).toEqual({
      essential: true,
      functional: false,
      marketing: true,
    });
  });

  it("reset clears localStorage and resets state", () => {
    const { result } = renderHook(() => useCookieConsent());

    act(() => {
      result.current.acceptAll();
    });
    expect(result.current.consented).toBe(true);

    act(() => {
      result.current.reset();
    });

    expect(result.current.consented).toBe(false);
    expect(result.current.preferences).toEqual(DEFAULT_PREFERENCES);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("restores consent from localStorage on mount", () => {
    const stored = {
      consented: true,
      preferences: {
        essential: true,
        functional: false,
        marketing: true,
      },
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));

    const { result } = renderHook(() => useCookieConsent());

    expect(result.current.consented).toBe(true);
    expect(result.current.preferences.marketing).toBe(true);
    expect(result.current.preferences.functional).toBe(false);
  });

  it("handles corrupted localStorage gracefully", () => {
    localStorage.setItem(STORAGE_KEY, "not-valid-json");

    const { result } = renderHook(() => useCookieConsent());

    expect(result.current.consented).toBe(false);
    expect(result.current.preferences).toEqual(DEFAULT_PREFERENCES);
  });

  it("always forces essential to true even if storage says otherwise", () => {
    const stored = {
      consented: true,
      preferences: {
        essential: false, // Tampered value
        functional: true,
        marketing: true,
      },
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));

    const { result } = renderHook(() => useCookieConsent());

    expect(result.current.preferences.essential).toBe(true);
  });

  it("ignores a previously stored `analytics` key without writing back", () => {
    // Visitors who saved consent before the analytics toggle was removed
    // still carry the old key; it must be dropped on read, not crash, and
    // must not trigger a write — it evaporates on their next save.
    const legacy =
      '{"consented":true,"preferences":{"essential":true,"analytics":true,"functional":false,"marketing":true}}';
    localStorage.setItem(STORAGE_KEY, legacy);

    const { result } = renderHook(() => useCookieConsent());

    expect(result.current.consented).toBe(true);
    expect(result.current.preferences).toEqual({
      essential: true,
      functional: false,
      marketing: true,
    });
    expect(localStorage.getItem(STORAGE_KEY)).toBe(legacy);
  });

  it("has no analytics preference — edge request logging is server-side and cookie-free", () => {
    expect(DEFAULT_PREFERENCES).toEqual({ essential: true, functional: false, marketing: false });
  });

  it("handles throwing localStorage gracefully without crashing", () => {
    const getSpy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("SecurityError", "SecurityError");
    });
    const setSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("SecurityError", "SecurityError");
    });
    const removeSpy = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("SecurityError", "SecurityError");
    });

    try {
      const { result } = renderHook(() => useCookieConsent());
      expect(result.current.consented).toBe(false);
      expect(result.current.preferences).toEqual(DEFAULT_PREFERENCES);

      act(() => {
        result.current.acceptAll();
      });
      expect(result.current.consented).toBe(true);
      expect(result.current.preferences.functional).toBe(true);

      act(() => {
        result.current.rejectAll();
      });
      expect(result.current.preferences.functional).toBe(false);

      act(() => {
        result.current.savePreferences({ functional: true, marketing: false });
      });
      expect(result.current.preferences).toEqual({
        essential: true,
        functional: true,
        marketing: false,
      });

      act(() => {
        result.current.reset();
      });
      expect(result.current.consented).toBe(false);
      expect(result.current.preferences).toEqual(DEFAULT_PREFERENCES);
    } finally {
      getSpy.mockRestore();
      setSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });
});
