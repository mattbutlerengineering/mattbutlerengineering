// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// Mock react-oidc-context before importing the hooks
const mockSigninRedirect = vi.fn();
const mockSignoutRedirect = vi.fn();
const mockSigninSilent = vi.fn();

const mockUseAuth = vi.fn();

vi.mock("react-oidc-context", () => ({
  useAuth: () => mockUseAuth(),
}));

import {
  useAuth,
  useAccessToken,
  useRequireAuth,
  useStaleSession,
  useSessionTiming,
} from "./hooks.js";
import { clearSignedOut } from "./signed-out.js";

const makeOIDCAuth = (overrides: Record<string, unknown> = {}) => ({
  isLoading: false,
  isAuthenticated: false,
  user: null,
  error: undefined,
  settings: { redirect_uri: "http://localhost:3000/callback" },
  signinRedirect: mockSigninRedirect,
  signoutRedirect: mockSignoutRedirect,
  signinSilent: mockSigninSilent,
  ...overrides,
});

const makeOIDCUser = (overrides: Record<string, unknown> = {}) => ({
  access_token: "access-token-123",
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  profile: {
    sub: "auth0|user-123",
    email: "test@example.com",
    email_verified: true,
    name: "Test User",
    picture: "https://example.com/pic.jpg",
    iss: "https://test.auth0.com/",
    aud: "https://api.example.com",
    exp: Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000),
  },
  ...overrides,
});

describe("useAuth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearSignedOut();
  });

  it("returns unauthenticated state when user is null", () => {
    mockUseAuth.mockReturnValue(makeOIDCAuth());

    const { result } = renderHook(() => useAuth());

    expect(result.current.isLoading).toBe(false);
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.user).toBeNull();
    expect(result.current.accessToken).toBeNull();
    expect(result.current.error).toBeUndefined();
  });

  it("returns authenticated state with user when user is set", () => {
    const oidcUser = makeOIDCUser();
    mockUseAuth.mockReturnValue(makeOIDCAuth({ isAuthenticated: true, user: oidcUser }));

    const { result } = renderHook(() => useAuth());

    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.user).toEqual({
      id: "auth0|user-123",
      email: "test@example.com",
      emailVerified: true,
      name: "Test User",
      picture: "https://example.com/pic.jpg",
      raw: oidcUser.profile,
    });
    expect(result.current.accessToken).toBe("access-token-123");
  });

  it("returns loading state", () => {
    mockUseAuth.mockReturnValue(makeOIDCAuth({ isLoading: true }));

    const { result } = renderHook(() => useAuth());

    expect(result.current.isLoading).toBe(true);
  });

  it("returns error when auth has error", () => {
    const error = new Error("Auth error");
    mockUseAuth.mockReturnValue(makeOIDCAuth({ error }));

    const { result } = renderHook(() => useAuth());

    expect(result.current.error).toBe(error);
  });

  it("calls signinRedirect when signIn is invoked", () => {
    mockUseAuth.mockReturnValue(makeOIDCAuth());

    const { result } = renderHook(() => useAuth());
    act(() => {
      result.current.signIn();
    });

    expect(mockSigninRedirect).toHaveBeenCalledOnce();
  });

  it("asks for credentials at the next sign-in after someone signed out (#15201)", () => {
    // Closing the tab before the identity provider finishes signing out leaves its session alive.
    mockUseAuth.mockReturnValue(makeOIDCAuth());
    const { result } = renderHook(() => useAuth());

    act(() => void result.current.signIn());
    expect(mockSigninRedirect.mock.lastCall![0]).not.toHaveProperty("prompt");

    act(() => void result.current.signOut());
    act(() => void result.current.signIn());
    expect(mockSigninRedirect.mock.lastCall![0]).toMatchObject({ prompt: "login" });

    act(() => clearSignedOut());
    act(() => void result.current.signIn());
    expect(mockSigninRedirect.mock.lastCall![0]).not.toHaveProperty("prompt");
  });

  it("still signs out when the browser refuses to store the marker (#15201)", () => {
    mockUseAuth.mockReturnValue(makeOIDCAuth());
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    const { result } = renderHook(() => useAuth());
    try {
      act(() => void result.current.signOut());
    } finally {
      setItem.mockRestore();
    }

    expect(mockSignoutRedirect).toHaveBeenCalledOnce();
  });

  it("calls signoutRedirect when signOut is invoked", () => {
    mockUseAuth.mockReturnValue(makeOIDCAuth());

    const { result } = renderHook(() => useAuth());
    act(() => {
      result.current.signOut();
    });

    expect(mockSignoutRedirect).toHaveBeenCalledOnce();
  });

  it("calls signinSilent when signInSilent is invoked", () => {
    mockSigninSilent.mockResolvedValue(null);
    mockUseAuth.mockReturnValue(makeOIDCAuth());

    const { result } = renderHook(() => useAuth());
    act(() => {
      result.current.signInSilent();
    });

    expect(mockSigninSilent).toHaveBeenCalledOnce();
  });

  // Consumers memoize on it (hospitality's useApiClient, #8258).
  it("keeps signInSilent stable across renders", () => {
    mockUseAuth.mockReturnValue(makeOIDCAuth());

    const { result, rerender } = renderHook(() => useAuth());
    const first = result.current.signInSilent;
    rerender();

    expect(result.current.signInSilent).toBe(first);
  });

  it("passes an explicit returnTo through OIDC state when signIn is invoked", () => {
    mockUseAuth.mockReturnValue(makeOIDCAuth());

    const { result } = renderHook(() => useAuth());
    act(() => {
      result.current.signIn({ returnTo: "/reservations?date=2026-09-01" });
    });

    expect(mockSigninRedirect).toHaveBeenCalledWith({
      state: { returnTo: "/reservations?date=2026-09-01" },
    });
  });

  it("defaults returnTo to the current location relative to the app base path", () => {
    window.history.replaceState(null, "", "/hospitality/guests?q=1");
    mockUseAuth.mockReturnValue(
      makeOIDCAuth({
        settings: { redirect_uri: "http://localhost:3000/hospitality/callback" },
      })
    );

    const { result } = renderHook(() => useAuth());
    act(() => {
      result.current.signIn();
    });

    expect(mockSigninRedirect).toHaveBeenCalledWith({
      state: { returnTo: "/guests?q=1" },
    });
    window.history.replaceState(null, "", "/");
  });

  it("derives returnTo as / when signIn is invoked from the callback path", () => {
    window.history.replaceState(null, "", "/hospitality/callback?code=abc&state=xyz");
    mockUseAuth.mockReturnValue(
      makeOIDCAuth({
        settings: { redirect_uri: "http://localhost:3000/hospitality/callback" },
      })
    );

    const { result } = renderHook(() => useAuth());
    act(() => {
      result.current.signIn();
    });

    expect(mockSigninRedirect).toHaveBeenCalledWith({
      state: { returnTo: "/" },
    });
    window.history.replaceState(null, "", "/");
  });

  it("maps user profile fields correctly when optional fields are missing", () => {
    const oidcUser = makeOIDCUser({
      profile: {
        sub: "auth0|user-456",
        iss: "https://test.auth0.com/",
        aud: "https://api.example.com",
        exp: Math.floor(Date.now() / 1000) + 3600,
        iat: Math.floor(Date.now() / 1000),
        // email, name, picture, email_verified all absent
      },
    });
    mockUseAuth.mockReturnValue(makeOIDCAuth({ isAuthenticated: true, user: oidcUser }));

    const { result } = renderHook(() => useAuth());

    expect(result.current.user?.id).toBe("auth0|user-456");
    expect(result.current.user?.email).toBeUndefined();
    expect(result.current.user?.name).toBeUndefined();
    expect(result.current.user?.picture).toBeUndefined();
    expect(result.current.user?.emailVerified).toBeUndefined();
  });
});

describe("useAccessToken", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns null when user is not authenticated", () => {
    mockUseAuth.mockReturnValue(makeOIDCAuth());

    const { result } = renderHook(() => useAccessToken());

    expect(result.current.accessToken).toBeNull();
    expect(result.current.refreshError).toBeNull();
  });

  it("returns access token when user is authenticated", () => {
    const oidcUser = makeOIDCUser();
    mockUseAuth.mockReturnValue(makeOIDCAuth({ isAuthenticated: true, user: oidcUser }));

    const { result } = renderHook(() => useAccessToken());

    expect(result.current.accessToken).toBe("access-token-123");
    expect(result.current.refreshError).toBeNull();
  });

  it("does not run its own renew timer (the library's automaticSilentRenew is the only renewer)", () => {
    mockUseAuth.mockReturnValue(
      makeOIDCAuth({
        isAuthenticated: true,
        user: makeOIDCUser({ expires_at: Math.floor(Date.now() / 1000) + 240 }),
      })
    );

    renderHook(() => useAccessToken());

    act(() => {
      vi.advanceTimersByTime(60 * 60 * 1000);
    });

    expect(mockSigninSilent).not.toHaveBeenCalled();
  });
});

describe("useRequireAuth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls signIn when not loading and not authenticated", () => {
    mockUseAuth.mockReturnValue(makeOIDCAuth({ isLoading: false, isAuthenticated: false }));

    renderHook(() => useRequireAuth());

    expect(mockSigninRedirect).toHaveBeenCalledOnce();
  });

  it("does not call signIn when loading", () => {
    mockUseAuth.mockReturnValue(makeOIDCAuth({ isLoading: true, isAuthenticated: false }));

    renderHook(() => useRequireAuth());

    expect(mockSigninRedirect).not.toHaveBeenCalled();
  });

  it("does not call signIn when authenticated", () => {
    const oidcUser = makeOIDCUser();
    mockUseAuth.mockReturnValue(
      makeOIDCAuth({ isLoading: false, isAuthenticated: true, user: oidcUser })
    );

    renderHook(() => useRequireAuth());

    expect(mockSigninRedirect).not.toHaveBeenCalled();
  });

  it("passes the current location as returnTo when redirecting to sign-in", () => {
    window.history.replaceState(null, "", "/hospitality/reservations?date=2026-09-01");
    mockUseAuth.mockReturnValue(
      makeOIDCAuth({
        isLoading: false,
        isAuthenticated: false,
        settings: { redirect_uri: "http://localhost:3000/hospitality/callback" },
      })
    );

    renderHook(() => useRequireAuth());

    expect(mockSigninRedirect).toHaveBeenCalledWith({
      state: { returnTo: "/reservations?date=2026-09-01" },
    });
    window.history.replaceState(null, "", "/");
  });

  it("returns auth state including user info", () => {
    const oidcUser = makeOIDCUser();
    mockUseAuth.mockReturnValue(makeOIDCAuth({ isAuthenticated: true, user: oidcUser }));

    const { result } = renderHook(() => useRequireAuth());

    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.user?.id).toBe("auth0|user-123");
    expect(result.current.accessToken).toBe("access-token-123");
  });

  it("triggers sign-in redirect when state transitions from loading to unauthenticated", () => {
    mockUseAuth.mockReturnValue(makeOIDCAuth({ isLoading: true, isAuthenticated: false }));

    const { rerender } = renderHook(() => useRequireAuth());
    expect(mockSigninRedirect).not.toHaveBeenCalled();

    mockUseAuth.mockReturnValue(makeOIDCAuth({ isLoading: false, isAuthenticated: false }));

    act(() => {
      rerender();
    });

    expect(mockSigninRedirect).toHaveBeenCalledOnce();
  });
});

describe("useAuth — navigator and error semantics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not report loading while a navigator (silent refresh) is in flight", () => {
    // react-oidc-context sets isLoading=true for the whole life of any
    // navigator call; a background refresh must never read as "loading".
    mockUseAuth.mockReturnValue(
      makeOIDCAuth({
        isLoading: true,
        isAuthenticated: true,
        user: makeOIDCUser(),
        activeNavigator: "signinSilent",
      })
    );

    const { result } = renderHook(() => useAuth());

    expect(result.current.isLoading).toBe(false);
    expect(result.current.isRefreshing).toBe(true);
    expect(result.current.activeNavigator).toBe("signinSilent");
  });

  it("does not report loading while the sign-in redirect is opening", () => {
    mockUseAuth.mockReturnValue(
      makeOIDCAuth({ isLoading: true, isAuthenticated: false, activeNavigator: "signinRedirect" })
    );

    const { result } = renderHook(() => useAuth());

    expect(result.current.isLoading).toBe(false);
    expect(result.current.isRefreshing).toBe(false);
    expect(result.current.activeNavigator).toBe("signinRedirect");
  });

  it.each(["signoutRedirect", "signoutPopup"] as const)(
    "keeps reporting loading during %s so the shell shows a loader, not a clickable login gate",
    (navigator) => {
      // oidc-client-ts removes the user (isAuthenticated=false) BEFORE the
      // end-session navigation. Without this the login gate flashes with an
      // enabled Sign In button that races the sign-out redirect.
      mockUseAuth.mockReturnValue(
        makeOIDCAuth({ isLoading: true, isAuthenticated: false, activeNavigator: navigator })
      );

      const { result } = renderHook(() => useAuth());

      expect(result.current.isLoading).toBe(true);
      expect(result.current.activeNavigator).toBe(navigator);
    }
  );

  it("still reports loading during bootstrap when no navigator is active", () => {
    mockUseAuth.mockReturnValue(makeOIDCAuth({ isLoading: true }));

    const { result } = renderHook(() => useAuth());

    expect(result.current.isLoading).toBe(true);
    expect(result.current.activeNavigator).toBeUndefined();
  });

  it.each(["signinSilent", "renewSilent"])(
    "routes a %s failure to refreshError instead of error",
    (source) => {
      const silent = Object.assign(new Error("renew failed"), { source });
      mockUseAuth.mockReturnValue(
        makeOIDCAuth({ isAuthenticated: true, user: makeOIDCUser(), error: silent })
      );

      const { result } = renderHook(() => useAuth());

      expect(result.current.error).toBeUndefined();
      expect(result.current.refreshError).toBe(silent);
    }
  );

  it("keeps an interactive sign-in failure on error with refreshError null", () => {
    const interactive = Object.assign(new Error("state mismatch"), { source: "signinCallback" });
    mockUseAuth.mockReturnValue(makeOIDCAuth({ error: interactive }));

    const { result } = renderHook(() => useAuth());

    expect(result.current.error).toBe(interactive);
    expect(result.current.refreshError).toBeNull();
  });

  it("reports sessionExpired when the stored user's token has already expired", () => {
    mockUseAuth.mockReturnValue(
      makeOIDCAuth({ isAuthenticated: false, user: makeOIDCUser({ expired: true }) })
    );

    const { result } = renderHook(() => useAuth());

    expect(result.current.sessionExpired).toBe(true);
  });

  it("reports sessionExpired=false for a live token and for no user", () => {
    mockUseAuth.mockReturnValue(
      makeOIDCAuth({ isAuthenticated: true, user: makeOIDCUser({ expired: false }) })
    );
    expect(renderHook(() => useAuth()).result.current.sessionExpired).toBe(false);

    mockUseAuth.mockReturnValue(makeOIDCAuth());
    expect(renderHook(() => useAuth()).result.current.sessionExpired).toBe(false);
  });
});

describe("useAccessToken — context-sourced refresh errors", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("surfaces a silent-renew error dispatched by react-oidc-context", () => {
    // The context-wrapped signinSilent never rejects — it dispatches ERROR
    // with source "signinSilent"/"renewSilent" — so refreshError must be
    // derived from the context error, not only from a local catch.
    const silent = Object.assign(new Error("iframe timed out"), { source: "renewSilent" });
    mockUseAuth.mockReturnValue(
      makeOIDCAuth({ isAuthenticated: true, user: makeOIDCUser(), error: silent })
    );

    const { result } = renderHook(() => useAccessToken());

    expect(result.current.refreshError).toBe(silent);
  });

  it("ignores interactive errors — those belong to useAuth().error", () => {
    const interactive = Object.assign(new Error("denied"), { source: "signinCallback" });
    mockUseAuth.mockReturnValue(
      makeOIDCAuth({ isAuthenticated: true, user: makeOIDCUser(), error: interactive })
    );

    const { result } = renderHook(() => useAccessToken());

    expect(result.current.refreshError).toBeNull();
  });
});

describe("useStaleSession", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reports how long an expired token has been expired", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T12:00:00Z"));
    const expiresAt = Math.floor(Date.now() / 1000) - 3600;
    mockUseAuth.mockReturnValue(makeOIDCAuth({ user: { expires_at: expiresAt, expired: true } }));
    const { result } = renderHook(() => useStaleSession());
    expect(result.current.expiredForMs).toBe(3600 * 1000);
  });

  it("reports nothing while the token is valid or absent", () => {
    mockUseAuth.mockReturnValue(
      makeOIDCAuth({ user: { expires_at: Math.floor(Date.now() / 1000) + 60, expired: false } })
    );
    expect(renderHook(() => useStaleSession()).result.current.expiredForMs).toBeUndefined();
    mockUseAuth.mockReturnValue(makeOIDCAuth());
    expect(renderHook(() => useStaleSession()).result.current.expiredForMs).toBeUndefined();
  });
});

function makeFakeJwt(payload: Record<string, unknown>): string {
  const encode = (value: Record<string, unknown>) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
  return `${encode({ alg: "RS256", typ: "JWT" })}.${encode(payload)}.signature`;
}

describe("useSessionTiming", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns undefined timing when unauthenticated", () => {
    mockUseAuth.mockReturnValue(makeOIDCAuth());

    const { result } = renderHook(() => useSessionTiming());

    expect(result.current).toEqual({ expiresAt: undefined, issuedAt: undefined });
  });

  it("updates expiresAt after silent refresh even when profile.exp is stale", () => {
    const staleIdTokenExp = 1_700_000_000;
    const firstAccessExp = 1_700_003_600;
    const firstAccessIat = 1_700_000_000;
    const renewedAccessExp = 1_700_007_200;
    const renewedAccessIat = 1_700_003_600;

    mockUseAuth.mockReturnValue(
      makeOIDCAuth({
        isAuthenticated: true,
        user: makeOIDCUser({
          access_token: makeFakeJwt({ iat: firstAccessIat, exp: firstAccessExp }),
          expires_at: firstAccessExp,
          profile: {
            sub: "auth0|user-123",
            exp: staleIdTokenExp,
            iat: staleIdTokenExp - 3600,
          },
        }),
      })
    );

    const { result, rerender } = renderHook(() => useSessionTiming());
    expect(result.current).toEqual({ expiresAt: firstAccessExp, issuedAt: firstAccessIat });

    // Simulate silent refresh updating access_token and expires_at while ID token profile stays stale.
    mockUseAuth.mockReturnValue(
      makeOIDCAuth({
        isAuthenticated: true,
        user: makeOIDCUser({
          access_token: makeFakeJwt({ iat: renewedAccessIat, exp: renewedAccessExp }),
          expires_at: renewedAccessExp,
          profile: {
            sub: "auth0|user-123",
            exp: staleIdTokenExp,
            iat: staleIdTokenExp - 3600,
          },
        }),
      })
    );

    rerender();
    expect(result.current).toEqual({ expiresAt: renewedAccessExp, issuedAt: renewedAccessIat });
  });

  it("returns issuedAt as undefined for opaque access tokens while keeping expiresAt", () => {
    const accessExp = 1_700_003_600;
    mockUseAuth.mockReturnValue(
      makeOIDCAuth({
        isAuthenticated: true,
        user: makeOIDCUser({
          access_token: "opaque-token-value",
          expires_at: accessExp,
        }),
      })
    );

    const { result } = renderHook(() => useSessionTiming());

    expect(result.current).toEqual({ expiresAt: accessExp, issuedAt: undefined });
  });

  it("handles UTF-8 claims in JWT payloads and rejects malformed/non-finite timing", () => {
    const accessExp = 1_700_003_600;
    const accessIat = 1_700_000_000;
    mockUseAuth.mockReturnValue(
      makeOIDCAuth({
        isAuthenticated: true,
        user: makeOIDCUser({
          access_token: makeFakeJwt({ name: "José Café", iat: accessIat }),
          expires_at: accessExp,
        }),
      })
    );
    expect(renderHook(() => useSessionTiming()).result.current).toEqual({
      expiresAt: accessExp,
      issuedAt: accessIat,
    });

    mockUseAuth.mockReturnValue(
      makeOIDCAuth({
        isAuthenticated: true,
        user: makeOIDCUser({
          access_token: makeFakeJwt({ iat: "not-a-number" }),
          expires_at: Number.NaN,
        }),
      })
    );
    expect(renderHook(() => useSessionTiming()).result.current).toEqual({
      expiresAt: undefined,
      issuedAt: undefined,
    });
  });
});
