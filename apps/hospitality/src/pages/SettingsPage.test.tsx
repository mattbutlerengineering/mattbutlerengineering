import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { SettingsPage } from "./SettingsPage.js";
import { ApiClientError } from "@mbe/api-client";
import { ERROR_COPY } from "../lib/describe-api-error.js";
import { useAuth } from "@mbe/auth/react";
import type { AuthUser, JWTPayload } from "@mbe/auth";
import { useTheme } from "../hooks/use-theme.js";
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@mbe/auth/react", () => ({ useAuth: vi.fn() }));
vi.mock("../hooks/use-theme.js", () => ({
  useTheme: vi.fn(),
}));

let access: { isManager: boolean; isPending: boolean };
vi.mock("../hooks/useIsManager.js", () => ({
  useManagerAccess: () => access,
  useIsManager: () => access.isManager,
}));
let teamRead: { data: unknown; error: Error | null };
const refetchTeam = vi.fn();
vi.mock("../hooks/useVenueTeam.js", () => ({
  useVenueTeam: () => ({ ...teamRead, refetch: refetchTeam }),
}));
vi.mock("../contexts/VenueContext.js", () => ({ useVenue: () => ({ selectedVenueId: "v1" }) }));
let timeUpgradesError: Error | null;
let timeUpgrades: { canManage: boolean; canPause: boolean; timeUpgradeMode: string } | undefined;
vi.mock("../hooks/useTimeUpgrades.js", () => ({
  useVenueTimeUpgradeSettings: () => ({
    data: timeUpgrades,
    isLoading: false,
    error: timeUpgradesError,
  }),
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

vi.mock("../components/LanguageRegionCard.js", () => ({
  LanguageRegionCard: () => <div data-testid="language-region-card" />,
}));

// The profile editor reads VenueContext and has its own suite (including axe)
// at components/venue-profile/VenueProfileCard.test.tsx; this page only has to
// place it.
let listening = false;
const venueCardIsListening = () => listening;
vi.mock("../components/venue-profile/VenueProfileCard.js", () => ({
  VenueProfileCard: function VenueProfileCard() {
    React.useEffect(() => {
      listening = true;
      return () => {
        listening = false;
      };
    }, []);
    return <input aria-label="Venue name" data-testid="venue-profile-card" />;
  },
}));

vi.mock("../components/golden-hour/experience-settings.js", () => ({
  ExperienceSettings: () => <div data-testid="experience-settings" />,
}));
vi.mock("../components/venue-table-choice/GuestTableChoiceCard.js", () => ({
  GuestTableChoiceCard: () => <div data-testid="guest-table-choice-card" />,
}));
vi.mock("../components/venue-tonight-note/TonightNoteCard.js", () => ({
  TonightNoteCard: () => <div data-testid="tonight-note-card" />,
}));

// Settings → Team has its own suite at components/venue-team/TeamRolesCard.test.tsx.
vi.mock("../components/venue-team/TeamRolesCard.js", () => ({
  TeamRolesCard: () => <div data-testid="team-roles-card" />,
}));

// Settings → Connect an AI assistant has its own suite at components/access-tokens/AccessTokensCard.test.tsx.
vi.mock("../components/access-tokens/AccessTokensCard.js", () => ({
  AccessTokensCard: () => <div data-testid="access-tokens-card" />,
}));

vi.mock("../components/agent-memory/AgentMemoryCard.js", () => ({
  AgentMemoryCard: () => <div id="chat-memory" tabIndex={-1} data-testid="agent-memory-card" />,
}));
vi.mock("../components/agent-autonomy/AgentAutonomyCard.js", () => ({
  AgentAutonomyCard: () => <div data-testid="agent-autonomy-card" />,
}));
vi.mock("../components/settings/VenueKnowledgeCard.js", () => ({
  VenueKnowledgeCard: () => <div data-testid="venue-knowledge-card" />,
}));
vi.mock("../components/settings/RemedyPolicyCard.js", () => ({
  RemedyPolicyCard: () => <div data-testid="remedy-policy-card" />,
}));
vi.mock("../components/settings/GuestBotSettingsCard.js", () => ({
  GuestBotSettingsCard: () => <div data-testid="guest-bot-settings-card" />,
}));
vi.mock("../components/settings/GuestEmailsSettingsCard.js", () => ({
  GuestEmailsSettingsCard: () => <div data-testid="guest-emails-settings-card" />,
}));
vi.mock("../components/settings/OwnerNotificationCard.js", () => ({
  OwnerNotificationCard: () => <div data-testid="owner-notification-card" />,
}));
vi.mock("../components/settings/TimeUpgradeModeCard.js", () => ({
  TimeUpgradeModeCard: () => <div data-testid="time-upgrade-settings-card" />,
}));
vi.mock("../components/settings/VenueGroupSettingsCard.js", () => ({
  VenueGroupSettingsCard: () => <div data-testid="venue-group-settings-card" />,
}));

vi.mock("../components/PageHeader", () => ({
  PageHeader: ({ title, description }: { title: string; description?: string }) => (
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

const mockToast = vi.fn();

vi.mock("@mattbutlerengineering/rialto", () => ({
  useToast: () => ({ toast: mockToast }),
  Avatar: ({ name }: { name?: string }) => <div data-testid="avatar">{name}</div>,
  Input: ({
    label,
    value,
    onChange,
    placeholder,
  }: {
    label?: string;
    value?: string;
    onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
    placeholder?: string;
  }) => (
    <label>
      {label}
      <input aria-label={label} value={value} onChange={onChange} placeholder={placeholder} />
    </label>
  ),
  Toggle: ({
    label,
    checked,
    onCheckedChange,
  }: {
    label?: string;
    checked?: boolean;
    onCheckedChange?: (checked: boolean) => void;
  }) => (
    <label>
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        onChange={(e) => onCheckedChange?.(e.target.checked)}
      />
      {label}
    </label>
  ),
  Alert: ({
    children,
    variant,
    onDismiss,
  }: {
    children: React.ReactNode;
    variant?: string;
    onDismiss?: () => void;
  }) => (
    <div data-testid="alert" data-variant={variant}>
      {children}
      {onDismiss && (
        <button data-testid="alert-dismiss" onClick={onDismiss}>
          Dismiss
        </button>
      )}
    </div>
  ),
  Button: ({
    children,
    onClick,
    disabled,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    disabled?: boolean;
  }) => (
    <button onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
  Card: ({ children, title }: { children: React.ReactNode; title?: React.ReactNode }) => (
    <div data-testid="card">
      <h1>{title}</h1>
      {children}
    </div>
  ),
  Divider: () => <hr />,
  Heading: ({ children, id }: { children: React.ReactNode; id?: string }) => (
    <h2 id={id}>{children}</h2>
  ),
  Select: (props: {
    label?: string;
    value?: string;
    options?: Array<{ value: string; label: string }>;
    onChange?: (value: string) => void;
  }) => (
    <div>
      <label>{props.label}</label>
      <select
        data-testid={`select-${props.label}`}
        value={props.value}
        onChange={(e) => props.onChange?.(e.target.value)}
      >
        {props.options?.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  ),
  Skeleton: () => <div data-testid="skeleton" />,
  SkeletonGroup: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="skeleton-group">{children}</div>
  ),
  Stack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  VisuallyHidden: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

// ── Typed mock factories ─────────────────────────────────────────────────────

function makeJWTPayload(overrides: Partial<JWTPayload> = {}): JWTPayload {
  return {
    sub: "user-1",
    iss: "https://test.auth0.com/",
    aud: "https://api.example.com",
    exp: Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000),
    name: "Test User",
    email: "test@example.com",
    ...overrides,
  };
}

function makeAuthUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: "user-1",
    name: "Test User",
    email: "test@example.com",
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
    accessToken: "token",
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

// ── Test helpers ─────────────────────────────────────────────────────────────

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
}

function renderPage(address = "/settings") {
  const Wrapper = createWrapper();
  return render(
    <Wrapper>
      <MemoryRouter initialEntries={[address]}>
        <SettingsPage />
        <Address />
      </MemoryRouter>
    </Wrapper>
  );
}

const sectionLinks = async () =>
  within(await screen.findByRole("navigation", { name: "Settings sections" }))
    .getAllByRole("link")
    .map((link) => link.textContent);

const defaultUser = {
  id: "u1",
  name: "Test User",
  email: "test@example.com",
  preferences: { theme: "system", emailNotifications: true, marketingEmails: false },
};

describe("SettingsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    access = { isManager: true, isPending: false };
    timeUpgrades = undefined;
    timeUpgradesError = null;
    teamRead = { data: {}, error: null };

    vi.mocked(useAuth).mockReturnValue(makeAuthResult());

    vi.mocked(useTheme).mockReturnValue({
      theme: "system",
      resolvedTheme: "light",
      setTheme: vi.fn(),
    });

    mockApiClient.users.me.mockResolvedValue(defaultUser);
    mockApiClient.users.updatePreferences.mockResolvedValue(defaultUser);
  });

  it("renders the settings page header", async () => {
    renderPage();
    expect(screen.getByText("Settings")).toBeDefined();
  });

  it("renders theme selection after loading", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Theme")).toBeDefined();
    });
  });

  it("opens the practice night (#15391)", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Run a Friday night" }));
    expect(screen.getByTestId("address")).toHaveTextContent("/timeline?rehearsal=true");
  });

  it("removes the placebo Venue Defaults and disabled Data & Privacy cards (#12874)", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Appearance")).toBeDefined();
    });
    expect(screen.queryByText("Venue Defaults")).toBeNull();
    expect(screen.queryByText("Data & Privacy")).toBeNull();
    expect(screen.queryByRole("button", { name: "Export" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(localStorage.getItem("mbe-hospitality-default-duration")).toBeNull();
    expect(localStorage.getItem("mbe-hospitality-default-party-size")).toBeNull();
    expect(localStorage.getItem("mbe-hospitality-auto-confirm")).toBeNull();
  });

  describe("sections (#15391)", () => {
    it.each([
      ["You", "/settings", "language-region-card"],
      ["Venue", "/settings?section=venue", "venue-group-settings-card"],
      ["Booking", "/settings?section=booking", "guest-table-choice-card"],
      ["Messages", "/settings?section=messages", "guest-emails-settings-card"],
      ["Assistant", "/settings?section=assistant", "agent-memory-card"],
      ["Team", "/settings?section=team", "team-roles-card"],
    ])("opens %s alone from its own address", async (name, address, card) => {
      renderPage(address);
      expect(await screen.findByTestId(card)).toBeVisible();
      expect(screen.getByRole("link", { name })).toHaveAttribute("aria-current", "page");
      if (name !== "You") expect(screen.queryByTestId("language-region-card")).toBeNull();
      if (name !== "Team") expect(screen.queryByTestId("team-roles-card")).toBeNull();
    });

    it("keeps unsaved text while another section is open", async () => {
      renderPage("/settings?section=venue");
      fireEvent.change(await screen.findByLabelText("Venue name"), { target: { value: "Marlo" } });

      fireEvent.click(screen.getByRole("link", { name: "Team" }));
      expect(screen.getByTestId("address")).toHaveTextContent("/settings?section=team");
      expect(screen.getByTestId("team-roles-card")).toBeVisible();
      expect(screen.getByLabelText("Venue name")).not.toBeVisible();

      fireEvent.click(screen.getByRole("link", { name: "Venue" }));
      expect(screen.getByLabelText("Venue name")).toBeVisible();
      expect(screen.getByLabelText("Venue name")).toHaveValue("Marlo");
    });

    it("shows a Host only the sections they can save in", async () => {
      access = { isManager: false, isPending: false };
      renderPage("/settings?section=team");
      expect(await sectionLinks()).toEqual(["You", "Assistant"]);
      expect(screen.getByText("Appearance")).toBeVisible();
      expect(screen.queryByTestId("team-roles-card")).toBeNull();
    });

    it("shows Booking to a Host who can pause time upgrades, and keeps it once they have", async () => {
      access = { isManager: false, isPending: false };
      timeUpgrades = { canManage: false, canPause: true, timeUpgradeMode: "ACTIVE" };
      const { unmount } = renderPage("/settings?section=booking");
      expect(await sectionLinks()).toEqual(["You", "Booking", "Assistant"]);

      timeUpgrades = { ...timeUpgrades, timeUpgradeMode: "DISABLED" };
      fireEvent.click(screen.getByRole("link", { name: "Booking" }));
      expect(screen.getByTestId("time-upgrade-settings-card")).toBeVisible();
      unmount();

      renderPage("/settings?section=booking");
      expect(await sectionLinks()).toEqual(["You", "Assistant"]);
    });

    it("keeps Booking for a Host when their pause permission can't be read", async () => {
      access = { isManager: false, isPending: false };
      timeUpgradesError = new Error("500");
      renderPage("/settings?section=booking");
      expect(await screen.findByTestId("time-upgrade-settings-card")).toBeVisible();
    });

    it("says so, with Retry, when the viewer's role can't be read", async () => {
      access = { isManager: false, isPending: false };
      teamRead = { data: undefined, error: new Error("500") };
      renderPage("/settings?section=team");
      expect(await screen.findByText("Appearance")).toBeVisible();
      fireEvent.click(screen.getByTestId("retry-button"));
      expect(refetchTeam).toHaveBeenCalled();
    });

    it("stops a hidden section's effects, so its dialogs let go of the keyboard", async () => {
      renderPage("/settings?section=venue");
      await screen.findByLabelText("Venue name");
      expect(venueCardIsListening()).toBe(true);
      fireEvent.click(screen.getByRole("link", { name: "Team" }));
      expect(venueCardIsListening()).toBe(false);
    });

    it("waits for the viewer's role before leaving a Manager's section", async () => {
      access = { isManager: false, isPending: true };
      renderPage("/settings?section=team");
      expect(await screen.findByRole("navigation")).toBeInTheDocument();
      expect(screen.queryByText("Appearance")).toBeNull();
    });

    it("opens chat's link to its memory at that card", async () => {
      const scrollIntoView = vi.fn();
      Element.prototype.scrollIntoView = scrollIntoView;
      renderPage("/settings#chat-memory");
      expect(await screen.findByTestId("agent-memory-card")).toBeVisible();
      expect(scrollIntoView.mock.contexts[0]).toBe(screen.getByTestId("agent-memory-card"));
      expect(screen.getByTestId("agent-memory-card")).toHaveFocus();
    });
  });

  it("offers no personal email switches, since nothing reads them (#14510)", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Appearance")).toBeDefined();
    });
    expect(screen.queryByText("Notifications")).toBeNull();
    expect(screen.queryByText("Email notifications")).toBeNull();
    expect(screen.queryByText("Marketing emails")).toBeNull();
  });

  it("renders sign out button", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Sign Out")).toBeDefined();
    });
  });

  describe("error state", () => {
    it("shows ErrorRetryBanner when user data fails to load", async () => {
      mockApiClient.users.me.mockRejectedValue(serverError("GET", "/api/v1/users/me"));
      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("error-retry-banner")).toBeDefined();
      });
      expect(screen.getByText("Couldn't load settings.")).toBeDefined();
      expect(screen.getByText(ERROR_COPY.serverError.detail)).toBeDefined();
      expect(screen.queryByText(/failed: 500/)).toBeNull();
    });

    it("retries user fetch when retry button is clicked", async () => {
      mockApiClient.users.me
        .mockRejectedValueOnce(new Error("Network error"))
        .mockResolvedValue(defaultUser);

      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("error-retry-banner")).toBeDefined();
      });

      screen.getByTestId("retry-button").click();

      await waitFor(() => {
        expect(screen.queryByTestId("error-retry-banner")).toBeNull();
        expect(screen.getByText("Settings")).toBeDefined();
      });
    });
  });

  describe("loading skeleton", () => {
    it("shows skeleton when auth is loading", () => {
      vi.mocked(useAuth).mockReturnValue(
        makeAuthResult({ accessToken: null, isLoading: true, user: null })
      );

      renderPage();
      expect(screen.getAllByTestId("skeleton").length).toBeGreaterThan(0);
    });

    it("shows skeleton while user data is fetching", () => {
      mockApiClient.users.me.mockReturnValue(new Promise(() => {})); // never resolves

      renderPage();
      expect(screen.getAllByTestId("skeleton").length).toBeGreaterThan(0);
    });
  });

  describe("theme change", () => {
    it("shows the local theme, not the server preference, when they differ (#4985)", async () => {
      vi.mocked(useTheme).mockReturnValue({
        theme: "dark",
        resolvedTheme: "dark",
        setTheme: vi.fn(),
      });
      mockApiClient.users.me.mockResolvedValue({
        ...defaultUser,
        preferences: { ...defaultUser.preferences, theme: "light" },
      });

      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("select-Theme")).toBeDefined();
      });
      expect(screen.getByTestId("select-Theme")).toHaveValue("dark");
    });

    it("calls setTheme and updatePreferences when theme is changed", async () => {
      const mockSetTheme = vi.fn();
      vi.mocked(useTheme).mockReturnValue({
        theme: "system",
        resolvedTheme: "light",
        setTheme: mockSetTheme,
      });

      mockApiClient.users.updatePreferences.mockResolvedValue({
        ...defaultUser,
        preferences: { theme: "dark" },
      });

      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("select-Theme")).toBeDefined();
      });

      fireEvent.change(screen.getByTestId("select-Theme"), {
        target: { value: "dark" },
      });

      expect(mockSetTheme).toHaveBeenCalledWith("dark");
      await waitFor(() => {
        expect(mockApiClient.users.updatePreferences).toHaveBeenCalledWith({ theme: "dark" });
      });
    });
  });

  describe("sign out", () => {
    it("calls signOut when sign out button is clicked", async () => {
      const mockSignOut = vi.fn();
      vi.mocked(useAuth).mockReturnValue(makeAuthResult({ signOut: mockSignOut }));

      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Sign Out")).toBeDefined();
      });

      fireEvent.click(screen.getByText("Sign Out"));
      expect(mockSignOut).toHaveBeenCalled();
    });
  });

  describe("save success and error alerts", () => {
    it("confirms with a success toast after saving preferences", async () => {
      mockApiClient.users.updatePreferences.mockResolvedValue({
        ...defaultUser,
        preferences: { theme: "dark" },
      });

      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("select-Theme")).toBeDefined();
      });

      fireEvent.change(screen.getByTestId("select-Theme"), {
        target: { value: "dark" },
      });

      await waitFor(() => {
        expect(mockToast).toHaveBeenCalledWith(
          expect.objectContaining({ title: "Settings saved", variant: "success" })
        );
      });
      expect(screen.queryByText("Settings saved")).toBeNull();
    });

    it("shows error alert when saving fails", async () => {
      mockApiClient.users.updatePreferences.mockRejectedValue(
        serverError("PATCH", "/api/v1/users/me/preferences")
      );

      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("select-Theme")).toBeDefined();
      });

      fireEvent.change(screen.getByTestId("select-Theme"), {
        target: { value: "dark" },
      });

      await waitFor(() => {
        expect(screen.getByText(ERROR_COPY.serverError.detail)).toBeDefined();
      });
      expect(screen.queryByText(/failed: 500/)).toBeNull();
      expect(screen.queryByText(/Failed to save settings/)).toBeNull();
    });
  });

  describe("account sidebar", () => {
    it("displays user email in sidebar", async () => {
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("test@example.com")).toBeDefined();
      });
    });
  });
});
