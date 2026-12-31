/* eslint-disable @typescript-eslint/no-explicit-any, @eslint-react/no-array-index-key */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiClientError } from "@mbe/api-client";
import { ERROR_COPY } from "../lib/describe-api-error.js";

/** A 500 the way `@mbe/api-client` raises it: `raw` is "<METHOD> <path> failed: 500 …". */
function serverError(method: string, path: string): ApiClientError {
  return new ApiClientError(
    {
      type: "about:blank",
      title: "Internal Server Error",
      status: 500,
      detail: "Internal Server Error",
    },
    method,
    path
  );
}

const { defaultAuthUser } = vi.hoisted(() => ({
  defaultAuthUser: {
    name: "Auth User",
    email: "auth@example.com",
    picture: "https://example.com/auth.jpg",
  },
}));

vi.mock("@mbe/auth/react", () => ({
  useAuth: vi.fn(() => ({
    user: defaultAuthUser,
    isAuthenticated: true,
    isRefreshing: false,
    sessionExpired: false,
  })),
  useSessionTiming: vi.fn(() => ({
    expiresAt: undefined,
    issuedAt: undefined,
  })),
}));

const mockApiClient = {
  users: {
    me: vi.fn(),
    update: vi.fn(),
    updatePreferences: vi.fn(),
    list: vi.fn(),
  },
};

vi.mock("../hooks/useApiClient.js", () => ({
  useApiClient: vi.fn(() => mockApiClient),
}));

vi.mock("../components/PageHeader", () => ({
  PageHeader: ({ title, description }: any) => (
    <div data-testid="page-header">
      <h1>{title}</h1>
      <span>{description}</span>
    </div>
  ),
}));

vi.mock("../components/ErrorRetryBanner", () => ({
  ErrorRetryBanner: ({
    title,
    error,
    onRetry,
  }: {
    title?: string;
    error: string;
    onRetry: () => void;
  }) => (
    <div data-testid="error-retry-banner">
      <strong>{title}</strong>
      <span>{error}</span>
      <button data-testid="retry-button" onClick={onRetry}>
        Retry
      </button>
    </div>
  ),
}));

vi.mock("./ProfilePage.module.css", () => ({
  default: {
    hero: "hero",
    heroAvatar: "heroAvatar",
    heroInfo: "heroInfo",
    heroAction: "heroAction",
    editPanel: "editPanel",
    editPanelOpen: "editPanelOpen",
    editHeader: "editHeader",
    sectionHeader: "sectionHeader",
    activityGrid: "activityGrid",
    activityItem: "activityItem",
    retryWrapper: "retryWrapper",
    heroSkeleton: "heroSkeleton",
    heroSkeletonText: "heroSkeletonText",
    avatarRing: "avatarRing",
    sessionCluster: "sessionCluster",
    sessionReadout: "sessionReadout",
    sessionCountdown: "sessionCountdown",
    sessionSeparator: "sessionSeparator",
    sessionStatus: "sessionStatus",
  },
}));

const mockToast = vi.fn();

vi.mock("@mattbutlerengineering/rialto", () => ({
  useToast: () => ({ toast: mockToast }),
  Alert: ({ children, variant, title, dismissible, onDismiss }: any) => (
    <div data-testid={`alert-${variant}`} role="alert">
      <strong>{title}</strong>
      {children}
      {dismissible && <button onClick={onDismiss}>Dismiss</button>}
    </div>
  ),
  Avatar: ({ name, src: _src }: any) => <div data-testid="avatar">{name}</div>,
  Badge: ({ children, variant }: any) => <span data-testid={`badge-${variant}`}>{children}</span>,
  Button: ({ children, onClick, disabled, variant }: any) => (
    <button onClick={onClick} disabled={disabled} data-variant={variant}>
      {children}
    </button>
  ),
  Card: ({ children }: any) => <div data-testid="card">{children}</div>,
  DataList: ({ items }: any) => (
    <dl data-testid="data-list">
      {items?.map((item: any, i: number) => (
        <div key={i}>
          <dt>{item.label}</dt>
          <dd>{typeof item.value === "string" ? item.value : item.value}</dd>
        </div>
      ))}
    </dl>
  ),
  Divider: () => <hr />,
  Meter: ({ label, value }: { label?: string; value?: number | null }) => (
    <div
      data-testid="meter"
      aria-label={label}
      data-value={value === null ? "null" : String(value)}
    />
  ),
  StatusLED: ({ variant, pulse, label }: { variant?: string; pulse?: boolean; label?: string }) => (
    <span data-testid={`status-led-${variant}`} data-pulse={String(Boolean(pulse))}>
      {label}
    </span>
  ),
  Input: ({
    label,
    value,
    onChange,
    placeholder,
    error,
    hint,
    required,
    showOptional,
    type,
  }: any) => (
    <div>
      <label>
        {label}
        {showOptional && " (optional)"}
      </label>
      <input
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        aria-invalid={error}
        type={type || "text"}
        required={required}
      />
      {hint && <span data-testid="hint">{hint}</span>}
    </div>
  ),
  Skeleton: ({ variant }: any) => <div data-testid={`skeleton-${variant}`} />,
  SkeletonGroup: ({ children }: any) => <div data-testid="skeleton-group">{children}</div>,
  Stack: ({ children }: any) => <div>{children}</div>,
  Text: ({ children }: any) => <span>{children}</span>,
  Toggle: ({ label, checked, onCheckedChange }: any) => (
    <label>
      {label}
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onCheckedChange?.(e.target.checked)}
      />
    </label>
  ),
}));

import { ProfilePage } from "./ProfilePage.js";
import { useAuth, useSessionTiming } from "@mbe/auth/react";

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

function renderPage() {
  const Wrapper = createWrapper();
  return render(
    <Wrapper>
      <ProfilePage />
    </Wrapper>
  );
}

const mockUser = {
  id: "user-123",
  name: "Test User",
  email: "test@example.com",
  picture: "https://example.com/photo.jpg",
  emailVerified: true,
  createdAt: "2025-01-15T10:00:00Z",
  updatedAt: new Date(Date.now() - 3600000).toISOString(), // 1 hour ago
  preferences: {
    theme: "system",
    emailNotifications: true,
    marketingEmails: false,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  mockApiClient.users.me.mockResolvedValue(mockUser);
});

describe("ProfilePage", () => {
  describe("loading state", () => {
    it("shows skeleton group while loading", () => {
      mockApiClient.users.me.mockReturnValue(new Promise(() => {})); // never resolves
      renderPage();

      expect(screen.getAllByTestId("skeleton-group").length).toBeGreaterThan(0);
      expect(screen.getByText("Loading your profile...")).toBeDefined();
    });
  });

  describe("error state", () => {
    it("shows ErrorRetryBanner when fetch fails", async () => {
      mockApiClient.users.me.mockRejectedValue(serverError("GET", "/api/v1/users/me"));
      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("error-retry-banner")).toBeDefined();
      });
      expect(screen.getByText("Couldn't load your profile.")).toBeDefined();
      expect(screen.getByText(ERROR_COPY.serverError.detail)).toBeDefined();
      expect(screen.queryByText(/failed: 500/)).toBeNull();
    });

    it("retries fetch via refetch when retry button is clicked", async () => {
      mockApiClient.users.me
        .mockRejectedValueOnce(new Error("Network error"))
        .mockResolvedValue(mockUser);

      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("error-retry-banner")).toBeDefined();
      });

      screen.getByTestId("retry-button").click();

      await waitFor(() => {
        expect(screen.queryByTestId("error-retry-banner")).toBeNull();
        expect(screen.getAllByText("Test User").length).toBeGreaterThan(0);
      });
    });
  });

  describe("loaded state", () => {
    it("displays user name and email", async () => {
      renderPage();

      await waitFor(() => {
        // Name appears in both Avatar mock and hero info Text
        expect(screen.getAllByText("Test User").length).toBeGreaterThan(0);
      });
      expect(screen.getByText("test@example.com")).toBeDefined();
    });

    it("shows Edit Profile button", async () => {
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Edit Profile")).toBeDefined();
      });
    });

    it("shows account details with user ID and email verified badge", async () => {
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("User ID")).toBeDefined();
      });
      expect(screen.getByText("user-123")).toBeDefined();
      expect(screen.getByText("Email Verified")).toBeDefined();

      const successBadges = screen.getAllByTestId("badge-success");
      expect(successBadges.length).toBeGreaterThan(0);
      expect(screen.getAllByText("Verified").length).toBeGreaterThan(0);
    });

    it("states member since, last updated and email status once each (#15349)", async () => {
      renderPage();

      expect(await screen.findByText("Member Since")).toBeInTheDocument();
      expect(screen.getByText("January 2025")).toBeInTheDocument();
      expect(screen.getByText("Last Updated")).toBeInTheDocument();
      expect(screen.getByText("Verified")).toBeInTheDocument();
    });
  });

  describe("edit mode", () => {
    it("clicking Edit Profile shows edit form with name and picture inputs", async () => {
      const user = userEvent.setup();
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Edit Profile")).toBeDefined();
      });

      await user.click(screen.getByText("Edit Profile"));

      expect(screen.getByPlaceholderText("Your name")).toBeDefined();
      expect(screen.getByPlaceholderText("https://example.com/photo.jpg")).toBeDefined();
    });

    it("name input is pre-filled with user name", async () => {
      const user = userEvent.setup();
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Edit Profile")).toBeDefined();
      });

      await user.click(screen.getByText("Edit Profile"));

      const nameInput = screen.getByPlaceholderText("Your name") as HTMLInputElement;
      expect(nameInput.value).toBe("Test User");
    });

    it("clearing name shows validation error and disables Save", async () => {
      const user = userEvent.setup();
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Edit Profile")).toBeDefined();
      });

      await user.click(screen.getByText("Edit Profile"));

      const nameInput = screen.getByPlaceholderText("Your name");
      await user.clear(nameInput);

      expect(screen.getByTestId("hint").textContent).toBe("Name is required");
      const saveBtn = screen.getByText("Save Changes") as HTMLButtonElement;
      expect(saveBtn.disabled).toBe(true);
    });

    it("save calls users.update with correct data", async () => {
      const updatedUser = { ...mockUser, name: "Updated Name" };
      mockApiClient.users.update.mockResolvedValue(updatedUser);

      const user = userEvent.setup();
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Edit Profile")).toBeDefined();
      });

      await user.click(screen.getByText("Edit Profile"));

      const nameInput = screen.getByPlaceholderText("Your name");
      await user.clear(nameInput);
      await user.type(nameInput, "Updated Name");

      await user.click(screen.getByText("Save Changes"));

      await waitFor(() => {
        expect(mockApiClient.users.update).toHaveBeenCalledWith("user-123", {
          name: "Updated Name",
          picture: "https://example.com/photo.jpg",
        });
      });
    });

    it("saving a blanked picture URL asks for the picture to be removed", async () => {
      mockApiClient.users.update.mockResolvedValue({ ...mockUser, picture: null });

      const user = userEvent.setup();
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Edit Profile")).toBeDefined();
      });

      await user.click(screen.getByText("Edit Profile"));
      await user.clear(screen.getByPlaceholderText("https://example.com/photo.jpg"));
      await user.click(screen.getByText("Save Changes"));

      await waitFor(() => {
        expect(mockApiClient.users.update).toHaveBeenCalledWith("user-123", {
          name: "Test User",
          picture: null,
        });
      });
    });

    it("save success confirms with a success toast", async () => {
      mockApiClient.users.update.mockResolvedValue({
        ...mockUser,
        name: "Updated",
      });

      const user = userEvent.setup();
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Edit Profile")).toBeDefined();
      });

      await user.click(screen.getByText("Edit Profile"));
      await user.click(screen.getByText("Save Changes"));

      await waitFor(() => {
        expect(mockToast).toHaveBeenCalledWith(
          expect.objectContaining({ title: "Profile updated", variant: "success" })
        );
      });
      expect(screen.queryByTestId("alert-success")).toBeNull();
    });

    it("save error shows error alert", async () => {
      mockApiClient.users.update.mockRejectedValue(serverError("PATCH", "/api/v1/users/user-1"));

      const user = userEvent.setup();
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Edit Profile")).toBeDefined();
      });

      await user.click(screen.getByText("Edit Profile"));
      await user.click(screen.getByText("Save Changes"));

      await waitFor(() => {
        expect(screen.getByTestId("alert-error")).toBeDefined();
      });
      expect(screen.getByText("Changes not saved.")).toBeDefined();
      expect(screen.getByText(ERROR_COPY.serverError.detail)).toBeDefined();
      expect(screen.queryByText(/failed: 500/)).toBeNull();
    });

    it("cancel reverts form data and hides edit form", async () => {
      const user = userEvent.setup();
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Edit Profile")).toBeDefined();
      });

      await user.click(screen.getByText("Edit Profile"));

      const nameInput = screen.getByPlaceholderText("Your name");
      await user.clear(nameInput);
      await user.type(nameInput, "Changed Name");

      await user.click(screen.getByText("Cancel"));

      // Edit form hidden, Edit Profile button visible again
      await waitFor(() => {
        expect(screen.getByText("Edit Profile")).toBeDefined();
      });

      // Re-open to verify data reverted
      await user.click(screen.getByText("Edit Profile"));
      const revertedInput = screen.getByPlaceholderText("Your name") as HTMLInputElement;
      expect(revertedInput.value).toBe("Test User");
    });

    it("ignores rapid duplicate submissions while profile save is in flight", async () => {
      const resolvers: Array<(value: typeof mockUser) => void> = [];
      mockApiClient.users.update.mockImplementation(
        () =>
          new Promise<typeof mockUser>((resolve) => {
            resolvers.push(resolve);
          })
      );

      const user = userEvent.setup();
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Edit Profile")).toBeDefined();
      });

      await user.click(screen.getByText("Edit Profile"));
      const saveButton = screen.getByText("Save Changes");
      act(() => {
        saveButton.click();
        saveButton.click();
      });

      await waitFor(() => {
        expect(mockApiClient.users.update.mock.calls.length).toBeGreaterThanOrEqual(1);
      });
      await Promise.resolve();
      await Promise.resolve();

      expect(mockApiClient.users.update).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolvers[0]!(mockUser);
      });
      await waitFor(() => {
        expect(mockToast).toHaveBeenCalledWith(
          expect.objectContaining({ title: "Profile updated", variant: "success" })
        );
      });

      await user.click(screen.getByText("Edit Profile"));
      await user.click(screen.getByText("Save Changes"));
      await waitFor(() => {
        expect(mockApiClient.users.update).toHaveBeenCalledTimes(2);
      });
    });
  });

  describe("helper functions via rendered output", () => {
    it("formatMemberSince formats date correctly", async () => {
      mockApiClient.users.me.mockResolvedValue({
        ...mockUser,
        createdAt: "2024-06-20T00:00:00Z",
      });

      renderPage();

      await waitFor(() => {
        expect(screen.getAllByText("June 2024").length).toBeGreaterThan(0);
      });
    });

    it("formatRelativeTime shows Just now for recent updates", async () => {
      mockApiClient.users.me.mockResolvedValue({
        ...mockUser,
        updatedAt: new Date().toISOString(),
      });

      renderPage();

      await waitFor(() => {
        expect(screen.getAllByText("Just now").length).toBeGreaterThan(0);
      });
    });

    it("formatRelativeTime shows minutes ago", async () => {
      mockApiClient.users.me.mockResolvedValue({
        ...mockUser,
        updatedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      });

      renderPage();

      await waitFor(() => {
        expect(screen.getAllByText("5m ago").length).toBeGreaterThan(0);
      });
    });

    it("formatRelativeTime shows hours ago", async () => {
      mockApiClient.users.me.mockResolvedValue({
        ...mockUser,
        updatedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
      });

      renderPage();

      await waitFor(() => {
        expect(screen.getAllByText("3h ago").length).toBeGreaterThan(0);
      });
    });

    it("formatRelativeTime shows days ago", async () => {
      mockApiClient.users.me.mockResolvedValue({
        ...mockUser,
        updatedAt: new Date(Date.now() - 7 * 86_400_000).toISOString(),
      });

      renderPage();

      await waitFor(() => {
        expect(screen.getAllByText("7d ago").length).toBeGreaterThan(0);
      });
    });
  });

  describe("arrival chime mute", () => {
    beforeEach(() => localStorage.clear());

    it("persists the per-device mute choice from a labelled switch", async () => {
      renderPage();
      const toggle = await screen.findByRole("switch", { name: "Mute arrival chime" });
      expect((toggle as HTMLInputElement).checked).toBe(false);

      fireEvent.click(toggle);

      expect(localStorage.getItem("mbe-hospitality-arrival-chime-muted")).toBe("true");
      expect((toggle as HTMLInputElement).checked).toBe(true);
    });
  });

  describe("session panel", () => {
    function mockSession(options: {
      expiresAt?: number;
      issuedAt?: number;
      raw?: Record<string, unknown>;
      isAuthenticated?: boolean;
      isRefreshing?: boolean;
      sessionExpired?: boolean;
    }) {
      vi.mocked(useAuth).mockReturnValue({
        user:
          options.raw === undefined ? defaultAuthUser : { ...defaultAuthUser, raw: options.raw },
        isAuthenticated: options.isAuthenticated ?? true,
        isRefreshing: options.isRefreshing ?? false,
        sessionExpired: options.sessionExpired ?? false,
      } as unknown as ReturnType<typeof useAuth>);
      vi.mocked(useSessionTiming).mockReturnValue({
        expiresAt: options.expiresAt,
        issuedAt: options.issuedAt,
      });
    }

    afterEach(() => {
      // Restore the factory default so later tests see no timing and an active auth user.
      vi.mocked(useAuth).mockImplementation(
        () =>
          ({
            user: defaultAuthUser,
            isAuthenticated: true,
            isRefreshing: false,
            sessionExpired: false,
          }) as unknown as ReturnType<typeof useAuth>
      );
      vi.mocked(useSessionTiming).mockImplementation(() => ({
        expiresAt: undefined,
        issuedAt: undefined,
      }));
    });

    it("renders the countdown and a pulsing success LED when plenty of life remains", async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      // ~10.5 minutes remaining keeps the minutes reel stable at 10 for the whole test.
      mockSession({ expiresAt: nowSec + 630, issuedAt: nowSec - 600 });

      renderPage();

      await waitFor(() => {
        expect(screen.getByRole("timer")).toBeDefined();
      });
      expect(screen.getByRole("timer").textContent).toMatch(/^10:\d{2}$/);

      const led = screen.getByTestId("status-led-success");
      expect(led.getAttribute("data-pulse")).toBe("true");

      // Lifetime elapsed meter reads a real number derived from iat/exp.
      const meter = screen.getByTestId("meter");
      expect(meter.getAttribute("data-value")).not.toBe("null");
      expect(Number(meter.getAttribute("data-value"))).toBeGreaterThan(0);
    });

    it("uses live access-token timing instead of a stale/expired ID token profile.exp", async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      mockSession({
        raw: { exp: nowSec - 3600, iat: nowSec - 7200 },
        expiresAt: nowSec + 630,
        issuedAt: nowSec - 600,
        isAuthenticated: true,
        sessionExpired: false,
      });

      renderPage();

      await waitFor(() => {
        expect(screen.getByRole("timer")).toBeDefined();
      });
      expect(screen.getByRole("timer").textContent).toMatch(/^10:\d{2}$/);
      expect(screen.getByTestId("status-led-success")).toBeDefined();
      expect(screen.queryByText("Session expired")).toBeNull();
    });

    it("shows a pulsing warning LED inside the 5-minute refresh window", async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      mockSession({ expiresAt: nowSec + 120, issuedAt: nowSec - 600 });

      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("status-led-warning")).toBeDefined();
      });
      expect(screen.getByTestId("status-led-warning").getAttribute("data-pulse")).toBe("true");
    });

    it("shows the refreshing state while a silent refresh is in flight", async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      mockSession({
        expiresAt: nowSec - 10,
        issuedAt: nowSec - 610,
        isAuthenticated: true,
        isRefreshing: true,
        sessionExpired: false,
      });

      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("status-led-warning")).toBeDefined();
      });
      expect(screen.getByTestId("status-led-warning").getAttribute("data-pulse")).toBe("true");
      expect(screen.queryByText("Session expired")).toBeNull();
    });

    it("never shows Session expired for an active authenticated session when clock passes expiresAt", async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      mockSession({
        expiresAt: nowSec - 60,
        issuedAt: nowSec - 660,
        isAuthenticated: true,
        isRefreshing: false,
        sessionExpired: false,
      });

      renderPage();

      await waitFor(() => {
        expect(screen.getByText("No active session token to read.")).toBeDefined();
      });
      expect(screen.queryByText("Session expired")).toBeNull();
      expect(screen.queryByTestId("status-led-danger")).toBeNull();
    });

    it("shows a steady danger LED and a zeroed countdown when sessionExpired is true", async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      mockSession({
        expiresAt: nowSec - 60,
        issuedAt: nowSec - 660,
        isAuthenticated: true,
        sessionExpired: true,
      });

      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("status-led-danger")).toBeDefined();
      });
      expect(screen.getByTestId("status-led-danger").getAttribute("data-pulse")).toBe("false");

      expect(screen.getByRole("timer").textContent).toBe("00:00");
    });

    it("renders an indeterminate meter when the issue-time claim is missing", async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      mockSession({ expiresAt: nowSec + 630 });

      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("meter")).toBeDefined();
      });
      expect(screen.getByTestId("meter").getAttribute("data-value")).toBe("null");
    });

    it("renders a quiet empty state with no NaN when no expiry timing exists", async () => {
      // Factory default has no access-token expiry timing.
      const { container } = renderPage();

      await waitFor(() => {
        expect(screen.getByText("No active session token to read.")).toBeDefined();
      });
      expect(screen.queryByRole("timer")).toBeNull();
      expect(screen.queryAllByTestId("meter")).toHaveLength(0);
      expect(container.textContent).not.toContain("NaN");
    });
  });
});
