// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// Capture OIDCProvider props for inspection
const mockOIDCProvider = vi.fn(({ children }: { children: React.ReactNode }) => (
  <div>{children}</div>
));

vi.mock("react-oidc-context", () => ({
  AuthProvider: (props: Record<string, unknown> & { children: React.ReactNode }) =>
    mockOIDCProvider(props),
  // SessionLifecycleProvider (nested inside AuthProvider) reads `events` here.
  useAuth: () => ({ events: undefined }),
}));

import { AuthProvider } from "./provider.js";
import { signinReturnTo } from "./signin-return-to.js";
import type { OIDCConfig } from "../types/index.js";
import { markSignedOut, wasSignedOut } from "./signed-out.js";

const baseConfig: OIDCConfig = {
  authority: "https://test.auth0.com",
  clientId: "client-abc",
  redirectUri: "https://app.example.com/callback",
};

describe("AuthProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders children inside the OIDC provider", () => {
    render(
      <AuthProvider config={baseConfig}>
        <div>child content</div>
      </AuthProvider>
    );

    expect(screen.getByText("child content")).toBeInTheDocument();
  });

  it("passes authority, client_id, and redirect_uri to OIDCProvider", () => {
    render(
      <AuthProvider config={baseConfig}>
        <div />
      </AuthProvider>
    );

    const props = mockOIDCProvider.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.authority).toBe("https://test.auth0.com");
    expect(props.client_id).toBe("client-abc");
    expect(props.redirect_uri).toBe("https://app.example.com/callback");
  });

  it("uses redirectUri as post_logout_redirect_uri when postLogoutRedirectUri is not provided", () => {
    render(
      <AuthProvider config={baseConfig}>
        <div />
      </AuthProvider>
    );

    const props = mockOIDCProvider.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.post_logout_redirect_uri).toBe("https://app.example.com/callback");
  });

  it("uses postLogoutRedirectUri when provided", () => {
    const config: OIDCConfig = {
      ...baseConfig,
      postLogoutRedirectUri: "https://app.example.com/logout",
    };

    render(
      <AuthProvider config={config}>
        <div />
      </AuthProvider>
    );

    const props = mockOIDCProvider.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.post_logout_redirect_uri).toBe("https://app.example.com/logout");
  });

  it("defaults scope to include offline_access so Auth0 issues a refresh token", () => {
    render(
      <AuthProvider config={baseConfig}>
        <div />
      </AuthProvider>
    );

    const props = mockOIDCProvider.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.scope).toBe("openid profile email offline_access");
  });

  it("leaves oidc-client-ts automaticSilentRenew at its default (the single renewer)", () => {
    render(
      <AuthProvider config={baseConfig}>
        <div />
      </AuthProvider>
    );

    const props = mockOIDCProvider.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.automaticSilentRenew).not.toBe(false);
  });

  it("revokes only the refresh token on sign-out", () => {
    render(
      <AuthProvider config={baseConfig}>
        <div />
      </AuthProvider>
    );

    const props = mockOIDCProvider.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.revokeTokensOnSignout).toBe(true);
    expect(props.revokeTokenTypes).toEqual(["refresh_token"]);
  });

  it("uses custom scope when provided", () => {
    const config: OIDCConfig = { ...baseConfig, scope: "openid email" };

    render(
      <AuthProvider config={config}>
        <div />
      </AuthProvider>
    );

    const props = mockOIDCProvider.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.scope).toBe("openid email");
  });

  it("passes audience in extraQueryParams when audience is provided", () => {
    const config: OIDCConfig = {
      ...baseConfig,
      audience: "https://api.example.com",
    };

    render(
      <AuthProvider config={config}>
        <div />
      </AuthProvider>
    );

    const props = mockOIDCProvider.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.extraQueryParams).toEqual({ audience: "https://api.example.com" });
  });

  it("does not pass extraQueryParams when audience is not provided", () => {
    render(
      <AuthProvider config={baseConfig}>
        <div />
      </AuthProvider>
    );

    const props = mockOIDCProvider.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(props.extraQueryParams).toBeUndefined();
  });

  it("cleans up URL after sign-in callback", () => {
    const replaceStateSpy = vi.spyOn(window.history, "replaceState");

    render(
      <AuthProvider config={baseConfig}>
        <div />
      </AuthProvider>
    );

    const props = mockOIDCProvider.mock.calls[0]?.[0] as Record<string, unknown>;
    const onSigninCallback = props.onSigninCallback as () => void;

    // Invoke the callback as OIDC library would
    onSigninCallback();

    expect(replaceStateSpy).toHaveBeenCalledWith({}, document.title, window.location.pathname);
  });

  it("calls onSigninCallback prop after sign-in", () => {
    const onSigninCallback = vi.fn();

    render(
      <AuthProvider config={baseConfig} onSigninCallback={onSigninCallback}>
        <div />
      </AuthProvider>
    );

    const props = mockOIDCProvider.mock.calls[0]?.[0] as Record<string, unknown>;
    const oidcCallback = props.onSigninCallback as () => void;

    oidcCallback();

    expect(onSigninCallback).toHaveBeenCalledOnce();
  });

  it("lets a completed sign-in end the ask-again that a sign-out started (#15201)", () => {
    markSignedOut();
    render(
      <AuthProvider config={baseConfig}>
        <div />
      </AuthProvider>
    );
    const props = mockOIDCProvider.mock.calls[0]?.[0] as Record<string, unknown>;
    (props.onSigninCallback as () => void)();

    expect(wasSignedOut()).toBe(false);
  });

  it("threads the round-tripped returnTo from OIDC state to the onSigninCallback prop", () => {
    const onSigninCallback = vi.fn();

    render(
      <AuthProvider config={baseConfig} onSigninCallback={onSigninCallback}>
        <div />
      </AuthProvider>
    );

    const props = mockOIDCProvider.mock.calls[0]?.[0] as Record<string, unknown>;
    const oidcCallback = props.onSigninCallback as (user?: unknown) => void;

    oidcCallback({ state: { returnTo: "/reservations?date=2026-09-01" } });

    expect(onSigninCallback).toHaveBeenCalledWith("/reservations?date=2026-09-01");
  });

  it("passes undefined instead of an unsafe returnTo (open-redirect guard)", () => {
    const onSigninCallback = vi.fn();

    render(
      <AuthProvider config={baseConfig} onSigninCallback={onSigninCallback}>
        <div />
      </AuthProvider>
    );

    const props = mockOIDCProvider.mock.calls[0]?.[0] as Record<string, unknown>;
    const oidcCallback = props.onSigninCallback as (user?: unknown) => void;

    oidcCallback({ state: { returnTo: "https://evil.com" } });
    oidcCallback({ state: { returnTo: "//evil.com" } });

    expect(onSigninCallback).toHaveBeenNthCalledWith(1, undefined);
    expect(onSigninCallback).toHaveBeenNthCalledWith(2, undefined);
  });

  it("passes undefined when the signed-in user carries no state", () => {
    const onSigninCallback = vi.fn();

    render(
      <AuthProvider config={baseConfig} onSigninCallback={onSigninCallback}>
        <div />
      </AuthProvider>
    );

    const props = mockOIDCProvider.mock.calls[0]?.[0] as Record<string, unknown>;
    const oidcCallback = props.onSigninCallback as (user?: unknown) => void;

    oidcCallback(undefined);
    oidcCallback({ state: undefined });

    expect(onSigninCallback).toHaveBeenNthCalledWith(1, undefined);
    expect(onSigninCallback).toHaveBeenNthCalledWith(2, undefined);
  });

  describe("signinReturnTo()", () => {
    const completeSignin = (user?: unknown) => {
      render(
        <AuthProvider config={baseConfig}>
          <div />
        </AuthProvider>
      );
      const props = mockOIDCProvider.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      (props.onSigninCallback as (user?: unknown) => void)(user);
    };

    it("returns the returnTo carried through sign-in, with no onSigninCallback prop", () => {
      completeSignin({ state: { returnTo: "/reservations?date=2026-09-01" } });
      expect(signinReturnTo()).toBe("/reservations?date=2026-09-01");
    });

    it("returns home when the sign-in carried no returnTo", () => {
      completeSignin({ state: { returnTo: "/guests" } });
      completeSignin({ state: undefined });
      expect(signinReturnTo()).toBe("/");
    });

    it.each(["https://evil.com/phish", "//evil.com", "/\\evil.com"])(
      "returns home instead of an unsafe returnTo %s (open-redirect guard)",
      (unsafe) => {
        completeSignin({ state: { returnTo: unsafe } });
        expect(signinReturnTo()).toBe("/");
      }
    );
  });

  it("does not throw when onSigninCallback prop is not provided", () => {
    render(
      <AuthProvider config={baseConfig}>
        <div />
      </AuthProvider>
    );

    const props = mockOIDCProvider.mock.calls[0]?.[0] as Record<string, unknown>;
    const oidcCallback = props.onSigninCallback as () => void;

    expect(() => oidcCallback()).not.toThrow();
  });
});
