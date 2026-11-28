import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import { SystemHealthBadge } from "./SystemHealthBadge.js";
import { useAuth } from "@mbe/auth/react";
import { useApiClient } from "../hooks/useApiClient.js";
import type { AuthUser, JWTPayload } from "@mbe/auth";
import type { SystemHealth } from "@mbe/api-client";
import React from "react";

vi.mock("@mbe/auth/react", () => ({
  useAuth: vi.fn(),
}));

vi.mock("../hooks/useApiClient.js", () => ({
  useApiClient: vi.fn(),
}));

vi.mock("@mattbutlerengineering/rialto", () => ({
  Badge: ({ children, variant }: { children: React.ReactNode; variant?: string }) => (
    <span data-testid="badge" data-variant={variant}>
      {children}
    </span>
  ),
  Button: ({
    children,
    ...props
  }: { children: React.ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
  Popover: ({ trigger, children }: { trigger: React.ReactNode; children: React.ReactNode }) => (
    <div data-testid="popover">
      {trigger}
      <div data-testid="popover-content">{children}</div>
    </div>
  ),
  Text: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <span className={className}>{children}</span>
  ),
}));

// ── Typed mock factories ─────────────────────────────────────────────────────

function makeJWTPayload(overrides: Partial<JWTPayload> = {}): JWTPayload {
  return {
    sub: "user-123",
    iss: "https://test.auth0.com/",
    aud: "https://api.example.com",
    exp: Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000),
    ...overrides,
  };
}

function makeAuthUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: "user-123",
    raw: makeJWTPayload(),
    ...overrides,
  };
}

type AuthReturnType = ReturnType<typeof useAuth>;

function makeAuthResult(overrides: Partial<AuthReturnType> = {}): AuthReturnType {
  return {
    isLoading: false,
    isAuthenticated: true,
    user: makeAuthUser(),
    accessToken: "mock-token",
    signIn: vi.fn(),
    signOut: vi.fn(),
    signInSilent: vi.fn(),
    error: undefined,
    activeNavigator: undefined,
    isRefreshing: false,
    sessionExpired: false,
    refreshError: null,
    ...overrides,
  };
}

type ApiClientReturnType = ReturnType<typeof useApiClient>;

function makeApiClient(systemFn = vi.fn(), rawGet = vi.fn()): ApiClientReturnType {
  return {
    health: { system: systemFn },
    client: { get: rawGet },
  } as unknown as ApiClientReturnType;
}

/**
 * Coarse (unauthenticated) `/health/system` snapshot: subsystem rollups only,
 * no per-service `checks` and no `migrations`. Mirrors the contract fixtures in
 * packages/api-client/src/health.test.ts.
 */
function makeCoarseHealth(overrides: Partial<SystemHealth> = {}): SystemHealth {
  return {
    status: "healthy",
    timestamp: "2026-01-15T12:00:00Z",
    requestId: "req-coarse",
    subsystems: {
      services: { status: "healthy" },
      static_sites: { status: "healthy" },
      ci: { status: "healthy" },
      deploys: { status: "healthy" },
    },
    ...overrides,
  };
}

describe("SystemHealthBadge", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders nothing for non-admin users", () => {
    vi.mocked(useAuth).mockReturnValue(
      makeAuthResult({ user: makeAuthUser({ raw: makeJWTPayload({ permissions: [] }) }) })
    );
    vi.mocked(useApiClient).mockReturnValue(makeApiClient());

    const { container } = render(<SystemHealthBadge />);
    expect(container.innerHTML).toBe("");
  });

  it("renders nothing when user has no permissions", () => {
    vi.mocked(useAuth).mockReturnValue(
      makeAuthResult({ user: makeAuthUser({ raw: makeJWTPayload() }) })
    );
    vi.mocked(useApiClient).mockReturnValue(makeApiClient());

    const { container } = render(<SystemHealthBadge />);
    expect(container.innerHTML).toBe("");
  });

  it("renders nothing when user is null", () => {
    vi.mocked(useAuth).mockReturnValue(makeAuthResult({ user: null }));
    vi.mocked(useApiClient).mockReturnValue(makeApiClient());

    const { container } = render(<SystemHealthBadge />);
    expect(container.innerHTML).toBe("");
  });

  it("uses the typed health.system() client method, not raw transport", async () => {
    vi.mocked(useAuth).mockReturnValue(
      makeAuthResult({ user: makeAuthUser({ raw: makeJWTPayload({ permissions: ["admin"] }) }) })
    );

    const systemFn = vi.fn().mockResolvedValue(makeCoarseHealth());
    const rawGet = vi.fn();
    vi.mocked(useApiClient).mockReturnValue(makeApiClient(systemFn, rawGet));

    await act(async () => {
      render(<SystemHealthBadge />);
    });

    await waitFor(() => {
      expect(systemFn).toHaveBeenCalled();
    });

    // Typed client method used; zero raw transport in the migrated site.
    expect(rawGet).not.toHaveBeenCalled();
    expect(useApiClient).toHaveBeenCalled();
  });

  it("fetches health data for admin users and renders badge", async () => {
    vi.mocked(useAuth).mockReturnValue(
      makeAuthResult({ user: makeAuthUser({ raw: makeJWTPayload({ permissions: ["admin"] }) }) })
    );

    const healthData: SystemHealth = {
      status: "healthy",
      timestamp: "2026-01-15T12:00:00Z",
      requestId: "req-detailed",
      subsystems: {
        services: {
          status: "degraded",
          checks: {
            "users-api": { status: "ok", latency: 42 },
            "reservations-api": { status: "error", latency: 150 },
          },
        },
        static_sites: { status: "healthy" },
        ci: { status: "healthy" },
        deploys: { status: "healthy" },
      },
    };

    const mockGet = vi.fn().mockResolvedValue(healthData);
    vi.mocked(useApiClient).mockReturnValue(makeApiClient(mockGet));

    await act(async () => {
      render(<SystemHealthBadge />);
    });

    await waitFor(() => {
      expect(screen.getByTestId("popover")).toBeDefined();
    });

    expect(screen.getByLabelText("System health: healthy")).toBeDefined();
    expect(screen.getByText("System Health")).toBeDefined();
    expect(screen.getByText("healthy")).toBeDefined();
    expect(screen.getByText("users-api")).toBeDefined();
    expect(screen.getByText("reservations-api")).toBeDefined();
    expect(screen.getByText("42ms")).toBeDefined();
    expect(screen.getByText("150ms")).toBeDefined();
    expect(screen.getByText("CI")).toBeDefined();
    expect(screen.getByText("Deploys")).toBeDefined();
  });

  it("handles fetch failure silently", async () => {
    vi.mocked(useAuth).mockReturnValue(
      makeAuthResult({ user: makeAuthUser({ raw: makeJWTPayload({ permissions: ["admin"] }) }) })
    );

    const mockGet = vi.fn().mockRejectedValue(new Error("Network error"));
    vi.mocked(useApiClient).mockReturnValue(makeApiClient(mockGet));

    await act(async () => {
      render(<SystemHealthBadge />);
    });

    // Should render nothing since health is null after fetch failure
    expect(screen.queryByTestId("popover")).toBeNull();
  });

  it("handles API error silently", async () => {
    vi.mocked(useAuth).mockReturnValue(
      makeAuthResult({ user: makeAuthUser({ raw: makeJWTPayload({ permissions: ["admin"] }) }) })
    );

    const mockGet = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("500 Service Unavailable"), { statusCode: 500 }));
    vi.mocked(useApiClient).mockReturnValue(makeApiClient(mockGet));

    await act(async () => {
      render(<SystemHealthBadge />);
    });

    expect(screen.queryByTestId("popover")).toBeNull();
  });

  it("renders subsystem rollups for a coarse response without per-service detail", async () => {
    vi.mocked(useAuth).mockReturnValue(
      makeAuthResult({ user: makeAuthUser({ raw: makeJWTPayload({ permissions: ["admin"] }) }) })
    );

    // Coarse response: rollup `status` per subsystem, no `checks` / latency.
    const healthData = makeCoarseHealth({
      status: "degraded",
      subsystems: {
        services: { status: "healthy" },
        static_sites: { status: "degraded" },
        ci: { status: "stale" },
        deploys: { status: "healthy" },
      },
    });

    const mockGet = vi.fn().mockResolvedValue(healthData);
    vi.mocked(useApiClient).mockReturnValue(makeApiClient(mockGet));

    await act(async () => {
      render(<SystemHealthBadge />);
    });

    await waitFor(() => {
      expect(screen.getByTestId("popover")).toBeDefined();
    });

    // Overall + subsystem rollups still render from the nested contract.
    expect(screen.getByText("degraded")).toBeDefined();
    expect(screen.getByText("Services")).toBeDefined();
    expect(screen.getByText("CI")).toBeDefined();
    expect(screen.getByText("Deploys")).toBeDefined();
    // No per-service breakdown without `checks`.
    expect(screen.queryByText("42ms")).toBeNull();
  });

  // #10349: the badge passed `color`, which rialto's Badge does not have, so
  // every status rendered in the neutral style.
  it.each([
    ["healthy", "success"],
    ["degraded", "warning"],
    ["unhealthy", "error"],
  ] as const)("passes the %s status to Badge as the %s variant", async (status, variant) => {
    vi.mocked(useAuth).mockReturnValue(
      makeAuthResult({ user: makeAuthUser({ raw: makeJWTPayload({ permissions: ["admin"] }) }) })
    );
    const systemFn = vi.fn().mockResolvedValue(makeCoarseHealth({ status }));
    vi.mocked(useApiClient).mockReturnValue(makeApiClient(systemFn));

    await act(async () => {
      render(<SystemHealthBadge />);
    });

    const badge = await screen.findByTestId("badge");
    expect(badge.getAttribute("data-variant")).toBe(variant);
    // Status stays in text, never colour alone.
    expect(badge.textContent).not.toBe("");
  });
});

describe("SystemHealthBadge — polling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("polls health every 60 seconds", async () => {
    vi.mocked(useAuth).mockReturnValue(
      makeAuthResult({ user: makeAuthUser({ raw: makeJWTPayload({ permissions: ["admin"] }) }) })
    );

    const mockGet = vi.fn().mockResolvedValue(makeCoarseHealth());
    vi.mocked(useApiClient).mockReturnValue(makeApiClient(mockGet));

    await act(async () => {
      render(<SystemHealthBadge />);
    });

    const initialCalls = mockGet.mock.calls.length;

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });

    expect(mockGet.mock.calls.length).toBeGreaterThan(initialCalls);
  });
});
