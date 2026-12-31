import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Routes, Route, useLocation, useParams } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useAuth, useAccessToken } from "@mbe/auth/react";
import { useVenueReadiness } from "../hooks/useVenueReadiness.js";
import type { VenueReadiness } from "../hooks/useVenueReadiness.js";
import { getSessionLapseCopy } from "../constants/session-lapse-copy.js";
import { localeRuntime } from "../i18n/runtime.js";

const SESSION_LAPSE_COPY = getSessionLapseCopy(localeRuntime.i18n.t);
import { useRecordCrumb } from "./availability/record-crumb.js";
import { DashboardLayout, ROUTE_LABEL_KEYS } from "./DashboardLayout.js";
import { useCommandPalette } from "../hooks/use-command-palette.js";
import { launchChat } from "../hooks/useChatLaunch.js";
import { PageHeader } from "./PageHeader.js";
import { ChatPage } from "../pages/ChatPage.js";
import React from "react";

import { PHONE_QUERY, TABLET_QUERY } from "../breakpoints.js";
vi.mock("../pages/ChatPage.js", () => ({
  ChatPage: () => <h1>Chat</h1>,
}));

vi.mock("@mbe/auth/react", () => ({
  useAuth: vi.fn(),
  useAccessToken: vi.fn(),
}));

vi.mock("../hooks/useVenueReadiness.js", () => ({
  useVenueReadiness: vi.fn(() => ({
    status: "operational",
    isLoading: false,
    completedSteps: [],
    nextStep: "hours",
  })),
}));

vi.mock("../hooks/useSSESync.js", () => ({
  SSESyncProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useSSESync: vi.fn(() => ({ reconnect: vi.fn() })),
  useSSEStatus: vi.fn(() => ({ isConnected: true, error: null })),
  useSSEEventFeed: vi.fn(() => []),
}));

vi.mock("../hooks/useArrivalAlerts.js", () => ({
  useArrivalAlerts: vi.fn(),
}));

vi.mock("../hooks/use-command-palette.js", () => ({
  useCommandPalette: vi.fn(() => ({
    open: false,
    setOpen: vi.fn(),
    items: [],
  })),
}));

vi.mock("@mattbutlerengineering/rialto", () => ({
  StickerPeel: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  // The chips in the sidebar read the icon registry; no glyph is enough here.
  getIcon: () => undefined,
  // As in rialto: read out as the name unless alt is "", then as the initials it shows.
  Avatar: ({ name, alt }: { name: string; alt?: string }) => {
    const label = (alt ?? name) || undefined;
    return (
      <span role={label ? "img" : undefined} aria-label={label}>
        {name.replace(/(\w)\w*\s*/g, "$1")}
      </span>
    );
  },
  Banner: ({
    children,
    action,
    onDismiss,
    dismissible,
  }: {
    children: React.ReactNode;
    action?: React.ReactNode;
    onDismiss?: () => void;
    dismissible?: boolean;
  }) => (
    <div role="alert" data-testid="refresh-banner">
      {children}
      {action}
      {dismissible && (
        <button aria-label="Dismiss" onClick={onDismiss}>
          x
        </button>
      )}
    </div>
  ),
  Breadcrumb: ({ items }: { items: Array<{ label: string; onClick?: () => void }> }) => (
    <nav data-testid="breadcrumb" aria-label="Breadcrumb">
      <ol>
        {items.map((item: { label: string; onClick?: () => void }, i: number) => (
          <li key={i} data-testid={`breadcrumb-item-${i}`}>
            {item.onClick ? (
              <button onClick={item.onClick}>{item.label}</button>
            ) : (
              <span aria-current="page">{item.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  ),
  CommandPalette: () => <div data-testid="command-palette" />,
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  ChatPanel: (props: {
    onClose: () => void;
    open?: boolean;
    mode?: "modal" | "docked";
    onExpand?: () => void;
    onAgentStateChange?: (state: {
      status: "idle" | "working" | "awaitingApproval" | "error";
      pendingCount: number;
      hasUnread: boolean;
    }) => void;
    draftSeed?: { id: string; text: string };
    onUndo?: (actionId: string) => Promise<void>;
    resourceIcon?: (action: { toolName: string }) => React.ReactNode;
    headerIcon?: React.ReactNode;
    headerTitle?: string;
    welcome?: { title?: string; description?: string };
    contextLabel?: string;
    screenContext?: Readonly<Record<string, unknown>>;
  }) => (
    <div
      data-testid="chat-panel"
      data-open={String(props.open)}
      data-mode={props.mode ?? ""}
      data-draft-seed={props.draftSeed?.text ?? ""}
      data-has-undo={String(typeof props.onUndo === "function")}
      data-header-title={props.headerTitle ?? ""}
      data-welcome={props.welcome ? JSON.stringify(props.welcome) : ""}
      data-context-label={props.contextLabel ?? ""}
      data-screen-context={props.screenContext ? JSON.stringify(props.screenContext) : ""}
    >
      <div data-testid="chat-header-icon">{props.headerIcon}</div>
      {props.resourceIcon?.({ toolName: "create_reservation" })}
      {props.onExpand && <button onClick={props.onExpand}>Expand chat</button>}
      {props.onAgentStateChange && (
        <button
          onClick={() =>
            props.onAgentStateChange?.({
              status: "awaitingApproval",
              pendingCount: 2,
              hasUnread: true,
            })
          }
        >
          Emit pending agent state
        </button>
      )}
      <button onClick={props.onClose}>Close chat</button>
      Chat Panel Content
    </div>
  ),
  StatusLED: ({ variant, pulse, label }: { variant?: string; pulse?: boolean; label?: string }) => (
    <span
      data-testid="status-led"
      data-variant={variant ?? ""}
      data-pulse={String(Boolean(pulse))}
      role={label ? "img" : "presentation"}
      aria-label={label}
    />
  ),
  Kbd: ({ children }: { children?: React.ReactNode }) => <kbd>{children}</kbd>,
  Handshake: ({ "aria-label": ariaLabel }: { "aria-label": string }) => (
    <div role="img" aria-label={ariaLabel} />
  ),
  Button: ({
    children,
    onClick,
    isLoading,
    loadingText,
    "aria-label": ariaLabel,
    "aria-expanded": ariaExpanded,
    "data-testid": testId,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    isLoading?: boolean;
    loadingText?: React.ReactNode;
    "aria-label"?: string;
    "aria-expanded"?: boolean;
    "data-testid"?: string;
  }) => (
    <button
      onClick={onClick}
      aria-busy={isLoading || undefined}
      aria-label={ariaLabel}
      aria-expanded={ariaExpanded}
      data-testid={testId}
      disabled={isLoading}
    >
      {isLoading && loadingText ? loadingText : children}
    </button>
  ),
  Stack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  VisuallyHidden: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Text: ({
    children,
    "data-testid": testId,
    "aria-hidden": hidden,
  }: {
    children: React.ReactNode;
    "data-testid"?: string;
    "aria-hidden"?: "true";
  }) => (
    <span data-testid={testId} aria-hidden={hidden}>
      {children}
    </span>
  ),
  Heading: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  useToast: () => ({ toast: vi.fn() }),
  useThemeState: () => ({
    preference: "system",
    setTheme: vi.fn(),
    resolved: "light",
  }),
  resolveTheme: vi.fn((t) => t),
}));

function AddressStub() {
  const { pathname, search } = useLocation();
  return <div data-testid="address">{pathname + search}</div>;
}

function RecordCrumbStub() {
  const { id } = useParams();
  useRecordCrumb(id === "named" ? "Edit Brunch" : null);
  return <div>Seasonal editor</div>;
}

describe("DashboardLayout", () => {
  beforeEach(() => {
    vi.mocked(useAuth).mockReturnValue({
      signIn: vi.fn(),
      signOut: vi.fn(),
      accessToken: "test-token",
    } as unknown as ReturnType<typeof useAuth>);
    vi.mocked(useAccessToken).mockReturnValue({
      accessToken: "test-token",
      refreshError: null,
    });
  });

  const signedInAs = (user: { name?: string; email?: string }) => {
    const signOut = vi.fn();
    vi.mocked(useAuth).mockReturnValue({
      signIn: vi.fn(),
      signOut,
      accessToken: "test-token",
      user,
    } as unknown as ReturnType<typeof useAuth>);
    return signOut;
  };

  // "onboarding" is a top-level sibling route here — matching the real app's
  // route tree (main.tsx), where /onboarding uses a separate OnboardingLayout
  // and is NOT nested inside DashboardLayout. This lets tests observe that
  // dashboard chrome (data-testid="dashboard-layout") never mounts when the
  // render-time gate redirects there (#3889).
  const renderLayout = (initialPath = "/") => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[initialPath]}>
          <Routes>
            <Route path="onboarding" element={<div>Onboarding Content</div>} />
            <Route path="/" element={<DashboardLayout />}>
              <Route path="timeline" element={<div>Timeline Content</div>} />
              <Route path="guests" element={<div>Guests Content</div>} />
              <Route
                path="floor-plans"
                element={
                  <>
                    <PageHeader title="Floor plans heading" />
                    <Link to="/availability/hours?service=s1">to services</Link>
                    <div>Floor Plans Content</div>
                  </>
                }
              />
              <Route path="floor-plans/:id" element={<div>Floor Plan Editor</div>} />
              <Route path="reservations" element={<div>Reservations Content</div>} />
              <Route path="briefing" element={<div>Briefing Content</div>} />
              <Route path="settings" element={<div>Settings Content</div>} />
              <Route path="dashboard" element={<div>Dashboard Content</div>} />
              <Route path="availability" element={<div>Availability Hub Content</div>} />
              <Route path="setup/hours" element={<div>Setup Hours Content</div>} />
              <Route path="chat" element={<ChatPage />} />
              <Route path="availability/seasonal/:id" element={<RecordCrumbStub />} />
              <Route path="availability/explain" element={<AddressStub />} />
              <Route
                path="availability/*"
                element={
                  <>
                    <PageHeader title="Availability heading" />
                    <div>Availability Content</div>
                  </>
                }
              />
              <Route path="*" element={<div>Not Found Content</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
  };

  /* #15506: the whole trail wrapped to three lines beside the bar's controls on a phone. */
  it.each([
    ["a phone", true, ["Availability", "Booking rules"]],
    ["a wider screen", false, ["Home", "Manage", "Availability", "Booking rules"]],
  ])("shows the breadcrumb that fits %s", (_, isPhone, labels) => {
    const matchMedia = vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          matches: isPhone && (query === PHONE_QUERY || query === TABLET_QUERY),
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList
    );
    renderLayout("/availability/booking-rules");
    const crumbs = within(screen.getByTestId("breadcrumb")).getAllByRole("listitem");
    expect(crumbs.map((crumb) => crumb.textContent)).toEqual(labels);
    matchMedia.mockRestore();
  });

  describe("who is signed in (#15201)", () => {
    it("shows the name in the side nav, with the only Sign Out there beside it", async () => {
      const signOut = signedInAs({ name: "Jane Doe", email: "jane@example.com" });
      renderLayout("/timeline");

      const who = screen.getByRole("group", { name: "Signed in as Jane Doe" });
      // The language is chosen in Settings, and only there (#15351).
      expect(screen.queryByRole("button", { name: /Language/ })).toBeNull();
      const signOutButton = screen.getByRole("button", { name: "Sign Out" });
      expect(who).toContainElement(signOutButton);
      await userEvent.setup().click(signOutButton);
      expect(signOut).toHaveBeenCalledOnce();
    });

    it("shows the email when the account has no name", () => {
      signedInAs({ name: " ", email: "jane@example.com" });
      renderLayout("/timeline");
      expect(
        screen.getByRole("group", { name: "Signed in as jane@example.com" })
      ).toBeInTheDocument();
    });

    it("still lists Sign Out in the command palette", () => {
      renderLayout("/timeline");
      const { sections } = vi.mocked(useCommandPalette).mock.lastCall![0];
      expect(sections.flatMap((s) => s.items.map((i) => i.label))).toContain("Sign Out");
    });

    it("opens the side nav from the phone's initials button", async () => {
      signedInAs({ name: "Jane Doe" });
      renderLayout("/timeline");

      const initials = screen.getByRole("button", { name: /Signed in as Jane Doe$/ });
      // The initials are what a voice user reads out, so they are part of the name (WCAG 2.5.3).
      expect(initials).toHaveAccessibleName(/^JD\b/);
      expect(initials).toHaveAttribute("aria-expanded", "false");
      await userEvent.setup().click(initials);
      expect(initials).toHaveAttribute("aria-expanded", "true");
    });
  });

  it("renders a loading state instead of dashboard chrome while readiness status is loading", () => {
    const loading: VenueReadiness = {
      status: "loading",
      completedSteps: [],
      nextStep: null,
      progress: 0,
    };
    vi.mocked(useVenueReadiness).mockReturnValue(loading);
    renderLayout("/timeline");
    // No dashboard chrome and no outlet content while readiness is unknown.
    expect(screen.queryByTestId("dashboard-layout")).not.toBeInTheDocument();
    expect(screen.queryByText("Timeline Content")).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Loading" })).toBeInTheDocument();
  });

  it("redirects to onboarding when no venue exists, without ever rendering dashboard chrome", () => {
    vi.mocked(useVenueReadiness).mockReturnValue({
      status: "no-venue",
      completedSteps: [],
      nextStep: null,
      progress: 0,
    });
    renderLayout("/timeline");
    expect(screen.getByText("Onboarding Content")).toBeDefined();
    expect(screen.queryByTestId("dashboard-layout")).not.toBeInTheDocument();
  });

  it("never sets window.__e2eChromePainted when no venue exists (regression guard for #3918)", () => {
    // Mirrors the flag the zero-venue E2E spec (e2e/onboarding.spec.ts) reads
    // instead of asserting DOM absence after the redirect settles — which
    // would pass even if chrome painted and the flash had already ended by
    // the time the assertion ran. This unit test is the executable proxy for
    // that E2E spec here: this environment has no E2E_AUTH0_* credentials, so
    // Playwright itself cannot run, but this exercises the exact same
    // render-time gate and instrumentation hook the spec depends on.
    const win = window as unknown as { __e2eChromePainted?: boolean };
    win.__e2eChromePainted = false;
    vi.mocked(useVenueReadiness).mockReturnValue({
      status: "no-venue",
      completedSteps: [],
      nextStep: null,
      progress: 0,
    });
    renderLayout("/timeline");
    expect(win.__e2eChromePainted).toBe(false);
  });

  it("never renders dashboard chrome across the loading -> no-venue transition", () => {
    const loading: VenueReadiness = {
      status: "loading",
      completedSteps: [],
      nextStep: null,
      progress: 0,
    };
    vi.mocked(useVenueReadiness).mockReturnValue(loading);

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // A fresh element tree per render call — reusing the same JSX object
    // reference across render()/rerender() lets React bail out of
    // re-rendering the whole subtree (props identity unchanged), which would
    // hide a real transition from ever reaching DashboardLayoutInner.
    const renderTree = () => (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/timeline"]}>
          <Routes>
            <Route path="onboarding" element={<div>Onboarding Content</div>} />
            <Route path="/" element={<DashboardLayout />}>
              <Route path="timeline" element={<div>Timeline Content</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const { rerender } = render(renderTree());

    expect(screen.queryByTestId("dashboard-layout")).not.toBeInTheDocument();
    expect(screen.queryByText("Timeline Content")).not.toBeInTheDocument();

    vi.mocked(useVenueReadiness).mockReturnValue({
      status: "no-venue",
      completedSteps: [],
      nextStep: null,
      progress: 0,
    });
    rerender(renderTree());

    expect(screen.queryByTestId("dashboard-layout")).not.toBeInTheDocument();
    expect(screen.queryByText("Timeline Content")).not.toBeInTheDocument();
    expect(screen.getByText("Onboarding Content")).toBeInTheDocument();
  });

  it.each(["/timeline", "/reservations", "/guests"])(
    "redirects %s to the Availability hub when status is setup",
    (path) => {
      vi.mocked(useVenueReadiness).mockReturnValue({
        status: "setup",
        completedSteps: [],
        nextStep: "onboarding",
        progress: 33,
      });
      renderLayout(path);
      expect(screen.getByText("Availability Hub Content")).toBeDefined();
    }
  );

  it("allows the dashboard as the post-onboarding landing when status is setup", () => {
    // A freshly-onboarded venue (basics + operating hours, no floor plan yet)
    // is in "setup" status. The dashboard is NOT operational-only, so it must
    // render as the landing page rather than bouncing to the map or /onboarding.
    const setupReadiness: VenueReadiness = {
      status: "setup",
      completedSteps: ["onboarding", "operating-hours"],
      nextStep: "floor-plan",
      progress: 66,
    };
    vi.mocked(useVenueReadiness).mockReturnValue(setupReadiness);
    renderLayout("/dashboard");
    expect(screen.getByText("Dashboard Content")).toBeDefined();
  });

  it("allows operational pages when status is operational", () => {
    vi.mocked(useVenueReadiness).mockReturnValue({
      status: "operational",
      completedSteps: ["onboarding", "operating-hours", "floor-plan"],
      nextStep: null,
      progress: 100,
    });
    renderLayout("/timeline");
    expect(screen.getByText("Timeline Content")).toBeDefined();
  });

  it("keeps a setup-status venue on the Availability hub", () => {
    vi.mocked(useVenueReadiness).mockReturnValue({
      status: "setup",
      completedSteps: ["onboarding"],
      nextStep: "operating-hours",
      progress: 33,
    });
    renderLayout("/availability");
    expect(screen.getByText("Availability Hub Content")).toBeDefined();
  });

  it("does NOT redirect /setup/hours to /timeline when operational (#4982)", () => {
    // Editing operating hours must stay reachable after a venue goes
    // operational.
    vi.mocked(useVenueReadiness).mockReturnValue({
      status: "operational",
      completedSteps: ["onboarding", "operating-hours", "floor-plan"],
      nextStep: null,
      progress: 100,
    });
    renderLayout("/setup/hours");
    expect(screen.getByText("Setup Hours Content")).toBeDefined();
  });

  describe("document title (#4973)", () => {
    beforeEach(() => {
      vi.mocked(useVenueReadiness).mockReturnValue({
        status: "operational",
        completedSteps: ["onboarding", "operating-hours", "floor-plan"],
        nextStep: null,
        progress: 100,
      });
    });

    it("sets a route-specific title on the timeline route", () => {
      renderLayout("/timeline");
      expect(document.title).toBe("Timeline · Hospitality");
    });

    it("sets a different title on the guests route", () => {
      renderLayout("/guests");
      expect(document.title).toBe("Guests · Hospitality");
    });

    it("sets a different title on the settings route", () => {
      renderLayout("/settings");
      expect(document.title).toBe("Settings · Hospitality");
    });

    it("names the Explain page then the walk page in the breadcrumb of the walk address", () => {
      renderLayout("/availability/explain/walk");
      const crumbs = screen.getAllByTestId(/^breadcrumb-item-/).map((item) => item.textContent);
      expect(crumbs).toEqual([
        "Home",
        "Manage",
        "Availability",
        "Explain this day",
        "Walk a request",
      ]);
    });

    it("returns from the walk to the day and party being explained", async () => {
      renderLayout(
        "/availability/explain/walk?date=2026-12-04&time=19:00&partySize=6&channel=online"
      );
      await userEvent.click(screen.getByRole("button", { name: "Explain this day" }));
      expect(screen.getByTestId("address")).toHaveTextContent(
        "/availability/explain?date=2026-12-04&partySize=6"
      );
    });

    it("titles the Explain page by its own name, not as details", () => {
      renderLayout("/availability/explain");
      expect(document.title).toBe("Explain this day · Hospitality");
    });

    it("titles an unknown top-level path as not found, not as a details page", () => {
      renderLayout("/nope-xyz");
      expect(document.title).toBe("Page not found · Hospitality");
    });
  });

  describe("resource identity scope", () => {
    const scope = (container: HTMLElement) =>
      container.querySelector<HTMLElement>("main [data-identity-scope]");

    it("tints the page content with its resource and puts the chip in the header", () => {
      const { container } = renderLayout("/floor-plans");
      const wrapper = scope(container);
      expect(wrapper?.getAttribute("data-identity")).toBe("place-3");
      expect(wrapper?.querySelector('[data-resource="floorPlan"]')).not.toBeNull();
    });

    it("changes the wrapper's slot and the header chip when navigating Floor Plan to Services", async () => {
      const { container } = renderLayout("/floor-plans");
      expect(scope(container)?.getAttribute("data-identity")).toBe("place-3");
      await userEvent.click(screen.getByText("to services"));
      const wrapper = scope(container);
      expect(wrapper?.getAttribute("data-identity")).toBe("offering-1");
      expect(wrapper?.querySelector('[data-resource="service"]')).not.toBeNull();
      expect(wrapper?.querySelector('[data-resource="floorPlan"]')).toBeNull();
    });

    it("resets to neutral on a utility page, with no chip in the header", () => {
      const { container } = renderLayout("/settings");
      expect(scope(container)?.getAttribute("data-identity")).toBe("none");
      expect(scope(container)?.querySelector("[data-resource]")).toBeNull();
    });
  });

  it("renders breadcrumbs and sidebar", () => {
    vi.mocked(useVenueReadiness).mockReturnValue({
      status: "operational",
      completedSteps: ["onboarding", "operating-hours", "floor-plan"],
      nextStep: null,
      progress: 100,
    });
    renderLayout("/timeline");
    expect(screen.getByTestId("breadcrumb")).toBeDefined();
    // Breadcrumb shows "Home" on the timeline route; sidebar shows "Timeline" nav item
    expect(screen.getByTestId("breadcrumb")).toHaveTextContent("Home");
  });

  it("reads the non-Mac command-palette modifier from the catalog", () => {
    vi.mocked(useVenueReadiness).mockReturnValue({
      status: "operational",
      completedSteps: ["onboarding", "operating-hours", "floor-plan"],
      nextStep: null,
      progress: 100,
    });
    const { i18n } = localeRuntime;
    const original = i18n.t("layout.ctrlKey");
    i18n.addResource(i18n.language, "translation", "layout.ctrlKey", "Strg");
    try {
      renderLayout("/timeline");
      expect(screen.getByText("Strg").tagName).toBe("KBD");
      expect(screen.queryByText("Ctrl")).toBeNull();
    } finally {
      i18n.addResource(i18n.language, "translation", "layout.ctrlKey", original);
    }
  });

  it("renders the chat route with a heading inside the main landmark (#4971)", () => {
    vi.mocked(useVenueReadiness).mockReturnValue({
      status: "operational",
      completedSteps: ["onboarding", "operating-hours", "floor-plan"],
      nextStep: null,
      progress: 100,
    });
    renderLayout("/chat");
    const heading = screen.getByRole("heading", { level: 1, name: "Chat" });
    expect(screen.getByRole("main")).toContainElement(heading);
    // The sidebar (and its nav items) must still be visible — this is what
    // gives the user a way back, unlike the pre-fix standalone /chat route.
    expect(screen.getByTestId("breadcrumb")).toBeInTheDocument();
  });

  it("has no Copilot nav item in sidebar", () => {
    vi.mocked(useVenueReadiness).mockReturnValue({
      status: "operational",
      completedSteps: ["onboarding", "operating-hours", "floor-plan"],
      nextStep: null,
      progress: 100,
    });
    renderLayout("/timeline");
    expect(screen.queryByText("Copilot")).not.toBeInTheDocument();
  });

  describe("breadcrumbs reflect current route", () => {
    beforeEach(() => {
      vi.mocked(useVenueReadiness).mockReturnValue({
        status: "operational",
        completedSteps: ["onboarding", "operating-hours", "floor-plan"],
        nextStep: null,
        progress: 100,
      });
    });

    it("shows Home as the sole current-page crumb on the dashboard route", () => {
      renderLayout("/dashboard");
      const items = screen.getAllByTestId(/^breadcrumb-item-/);
      expect(items).toHaveLength(1);
      expect(items[0]).toHaveTextContent("Home");
      expect(items[0]!.querySelector("[aria-current='page']")).not.toBeNull();
    });

    it("shows Home > Tonight > Timeline on the timeline route, Home linking to /dashboard", async () => {
      renderLayout("/timeline");
      const items = screen.getAllByTestId(/^breadcrumb-item-/);
      expect(items.map((item) => item.textContent)).toEqual(["Home", "Tonight", "Timeline"]);
      // The section crumb is a label, not a link.
      expect(items[1]!.querySelector("button")).toBeNull();
      expect(items[1]!.querySelector("a")).toBeNull();
      const home = items[0]!.querySelector("button");
      expect(home).not.toBeNull();
      await userEvent.click(home!);
      expect(screen.getByText("Dashboard Content")).toBeInTheDocument();
    });

    it("shows Home > Guests & insights > Guests on the guests route", () => {
      renderLayout("/guests");
      const items = screen.getAllByTestId(/^breadcrumb-item-/);
      expect(items.map((item) => item.textContent)).toEqual([
        "Home",
        "Guests & insights",
        "Guests",
      ]);
      // Last item is current page (no onClick)
      expect(items[2]!.querySelector("[aria-current='page']")).not.toBeNull();
    });

    it("shows Home > Floor Plan on the floor-plans route", () => {
      renderLayout("/floor-plans");
      const items = screen.getAllByTestId(/^breadcrumb-item-/);
      expect(items).toHaveLength(2);
      expect(items[0]).toHaveTextContent("Home");
      expect(items[1]).toHaveTextContent("Floor Plan");
    });

    it("labels the chat page Chat, not Details", () => {
      renderLayout("/chat");
      const items = screen.getAllByTestId(/^breadcrumb-item-/);
      expect(items).toHaveLength(2);
      expect(items[1]).toHaveTextContent("Chat");
    });

    it("names the record in the last crumb when the page supplies it", () => {
      renderLayout("/availability/seasonal/named");
      const items = screen.getAllByTestId(/^breadcrumb-item-/);
      expect(items.at(-1)).toHaveTextContent("Edit Brunch");
    });

    it("shows Home > Floor Plan > Floor Plan for nested floor-plan route", () => {
      renderLayout("/floor-plans/abc-123");
      const items = screen.getAllByTestId(/^breadcrumb-item-/);
      expect(items).toHaveLength(3);
      expect(items[0]).toHaveTextContent("Home");
      expect(items[1]).toHaveTextContent("Floor Plan");
      expect(items[2]).toHaveTextContent("Floor Plan");
      // Middle item is clickable, last is current page
      expect(items[1]!.querySelector("button")).not.toBeNull();
      expect(items[2]!.querySelector("[aria-current='page']")).not.toBeNull();
    });

    // Every address in the availability-hub route table (architecture.md "Address state").
    it.each([
      ["/availability", ["Availability"]],
      ["/availability/hours", ["Availability", "Regular hours"]],
      ["/availability/seasonal", ["Availability", "Seasonal hours"]],
      ["/availability/seasonal/new", ["Availability", "Seasonal hours", "New seasonal hours"]],
      ["/availability/seasonal/sch-1", ["Availability", "Seasonal hours", "Edit seasonal hours"]],
      [
        "/availability/seasonal/compare",
        ["Availability", "Seasonal hours", "Edit one service across all hours"],
      ],
      ["/availability/special-dates", ["Availability", "Date exceptions"]],
      ["/availability/closures", ["Availability", "Blocks"]],
      ["/availability/floor-plans/fp-1", ["Availability", "Floor plans", "Floor Plan"]],
      ["/availability/calendar", ["Availability", "Calendar"]],
      ["/availability/booking-rules", ["Availability", "Booking rules"]],
      ["/availability/history", ["Availability", "History"]],
    ] as const)("never reads Details on %s", (path, labels) => {
      renderLayout(path);
      const items = screen.getAllByTestId(/^breadcrumb-item-/);
      expect(items.map((item) => item.textContent)).toEqual(["Home", "Manage", ...labels]);
      expect(document.title).toContain(labels.at(-1));
    });

    it("shows Home > Tonight > Tonight's Service on the briefing route (A10.4)", () => {
      renderLayout("/briefing");
      const items = screen.getAllByTestId(/^breadcrumb-item-/);
      expect(items.map((item) => item.textContent)).toEqual([
        "Home",
        "Tonight",
        "Tonight's Service",
      ]);
      expect(items[2]!.querySelector("[aria-current='page']")).not.toBeNull();
    });

    it("shows Home > Account > Settings on the settings route", () => {
      renderLayout("/settings");
      const items = screen.getAllByTestId(/^breadcrumb-item-/);
      expect(items.map((item) => item.textContent)).toEqual(["Home", "Account", "Settings"]);
    });

    it("shows Home > Events on the events route, not Page not found (#12429)", () => {
      renderLayout("/events");
      const items = screen.getAllByTestId(/^breadcrumb-item-/);
      expect(items).toHaveLength(2);
      expect(items[0]).toHaveTextContent("Home");
      expect(items[1]).toHaveTextContent("Events");
      expect(document.title).toContain("Events");
    });

    it("shows Events as the parent crumb on an event record route (#12429)", () => {
      renderLayout("/events/evt-1");
      const items = screen.getAllByTestId(/^breadcrumb-item-/);
      expect(items).toHaveLength(3);
      expect(items[0]).toHaveTextContent("Home");
      expect(items[1]).toHaveTextContent("Events");
    });

    it("shows Home > Host stand on the host route, not Page not found (#12429)", () => {
      renderLayout("/host");
      const items = screen.getAllByTestId(/^breadcrumb-item-/);
      expect(items.map((item) => item.textContent)).toEqual(["Home", "Tonight", "Host stand"]);
      expect(document.title).toContain("Host stand");
    });

    it("leads from the availability guide back to Availability (#15346)", async () => {
      renderLayout("/help/availability");
      const items = screen.getAllByTestId(/^breadcrumb-item-/);
      expect(items.map((item) => item.textContent)).toEqual([
        "Home",
        "Availability",
        "How availability works",
      ]);
      await userEvent.click(within(items[1]!).getByRole("button"));
      expect(screen.getByText("Availability Hub Content")).toBeInTheDocument();
    });

    it("titles bare /help as not found, since only /help/availability is a route (#12429)", () => {
      renderLayout("/help");
      const items = screen.getAllByTestId(/^breadcrumb-item-/);
      expect(items).toHaveLength(2);
      expect(items[1]).toHaveTextContent("Page not found");
      expect(document.title).toBe("Page not found · Hospitality");
    });

    it("titles /help/nope as not found, since only /help/availability is a route under help (#12429)", () => {
      renderLayout("/help/nope");
      const items = screen.getAllByTestId(/^breadcrumb-item-/);
      expect(items).toHaveLength(3);
      expect(items[0]).toHaveTextContent("Home");
      expect(items[1]).toHaveTextContent("Help");
      // "/help" is not itself a route, so its crumb must not link there.
      expect(items[1]!.querySelector("button")).toBeNull();
      expect(items[2]).toHaveTextContent("Page not found");
      expect(document.title).toBe("Page not found · Hospitality");
    });

    it("Home breadcrumb links to /timeline", async () => {
      renderLayout("/guests");
      const homeLink = screen.getByTestId("breadcrumb-item-0").querySelector("button");
      expect(homeLink).not.toBeNull();
      expect(homeLink).toHaveTextContent("Home");
    });
  });

  it("chat wrapper has z-index style to clear the navbar stacking context", async () => {
    vi.mocked(useVenueReadiness).mockReturnValue({
      status: "operational",
      completedSteps: ["onboarding", "operating-hours", "floor-plan"],
      nextStep: null,
      progress: 100,
    });
    renderLayout("/");

    const chatNav = screen.getByText("Chat panel");
    const user = userEvent.setup();
    await user.click(chatNav);

    const wrapper = screen.getByTestId("chat-panel").closest("[data-chat-wrapper]") as HTMLElement;
    expect(wrapper).not.toBeNull();
    expect(wrapper.style.zIndex).toBeTruthy();
    expect(screen.getByTestId("chat-panel")).toHaveAttribute("data-has-undo", "true");
    expect(screen.getByTestId("chat-panel")).toHaveAttribute("data-header-title", "Chat");
    const headerIcon = screen
      .getByTestId("chat-header-icon")
      .querySelector('svg[data-resource="chat"]');
    expect(headerIcon).not.toBeNull();
    expect(headerIcon?.getAttribute("width")).toBe("24");
    const welcome = JSON.parse(
      screen.getByTestId("chat-panel").getAttribute("data-welcome") || "{}"
    ) as { title?: string; description?: string };
    expect(welcome.title).toBe("What's happening on the timeline?");
    expect(welcome.description).toMatch(/reservations/i);
    expect(welcome.description).toMatch(/tables/i);
    expect(welcome.description).toMatch(/walk-in/i);
  });

  describe("session refresh banner", () => {
    beforeEach(() => {
      vi.mocked(useVenueReadiness).mockReturnValue({
        status: "operational",
        completedSteps: ["onboarding", "operating-hours", "floor-plan"],
        nextStep: null,
        progress: 100,
      });
    });

    it("renders an alert banner when the silent refresh fails", () => {
      vi.mocked(useAccessToken).mockReturnValue({
        accessToken: "test-token",
        refreshError: new Error("refresh failed"),
      });

      renderLayout("/timeline");

      expect(screen.getByTestId("refresh-banner")).toHaveTextContent(
        `${SESSION_LAPSE_COPY.refreshFailedLead} ${SESSION_LAPSE_COPY.body}`
      );
    });

    it("does not render the banner when there is no refresh error", () => {
      renderLayout("/timeline");

      expect(screen.queryByTestId("refresh-banner")).not.toBeInTheDocument();
    });

    it("hides the banner when dismissed", async () => {
      vi.mocked(useAccessToken).mockReturnValue({
        accessToken: "test-token",
        refreshError: new Error("refresh failed"),
      });

      renderLayout("/timeline");
      const user = userEvent.setup();
      await user.click(screen.getByLabelText("Dismiss"));

      expect(screen.queryByTestId("refresh-banner")).not.toBeInTheDocument();
    });

    it("signs in again with the current location as returnTo", async () => {
      const signIn = vi.fn();
      vi.mocked(useAuth).mockReturnValue({
        signIn,
        signOut: vi.fn(),
        accessToken: "test-token",
      } as unknown as ReturnType<typeof useAuth>);
      vi.mocked(useAccessToken).mockReturnValue({
        accessToken: "test-token",
        refreshError: new Error("refresh failed"),
      });

      renderLayout("/reservations?date=2026-09-01");
      const user = userEvent.setup();
      const actionButton = screen.getByRole("button", { name: SESSION_LAPSE_COPY.action });
      expect(actionButton).toHaveAccessibleName(SESSION_LAPSE_COPY.action);
      await user.click(actionButton);

      expect(signIn).toHaveBeenCalledWith({ returnTo: "/reservations?date=2026-09-01" });
      expect(actionButton).not.toHaveAttribute("aria-busy");
    });

    it("shows the busy label and blocks a second click while the redirect is in flight", async () => {
      const signIn = vi.fn();
      vi.mocked(useAuth).mockReturnValue({
        signIn,
        signOut: vi.fn(),
        accessToken: "test-token",
        activeNavigator: "signinRedirect",
      } as unknown as ReturnType<typeof useAuth>);
      vi.mocked(useAccessToken).mockReturnValue({
        accessToken: "test-token",
        refreshError: new Error("refresh failed"),
      });

      renderLayout("/timeline");
      const busyButton = screen.getByRole("button", { name: SESSION_LAPSE_COPY.actionBusy });
      expect(busyButton).toHaveAttribute("aria-busy", "true");
      await userEvent.setup().click(busyButton);

      expect(signIn).not.toHaveBeenCalled();
    });
  });

  describe("main-content focus indicator (#5159)", () => {
    beforeEach(() => {
      vi.mocked(useVenueReadiness).mockReturnValue({
        status: "operational",
        completedSteps: ["onboarding", "operating-hours", "floor-plan"],
        nextStep: null,
        progress: 100,
      });
    });

    it("does not zero the outline via an inline style, leaving :focus-visible in control", () => {
      renderLayout("/timeline");
      const main = screen.getByRole("main");
      expect(main.getAttribute("style") ?? "").not.toMatch(/outline/);
    });

    it("pairs .content's outline:none with a :focus-visible box-shadow replacement", () => {
      const css = readFileSync(
        resolve(dirname(fileURLToPath(import.meta.url)), "DashboardLayout.module.css"),
        "utf-8"
      );
      const focusRule = css.match(/\.content:focus-visible\s*\{([^}]*)\}/)?.[1] ?? "";
      expect(focusRule).toMatch(/outline:\s*none/);
      expect(focusRule).toMatch(/box-shadow:\s*var\(--rialto-shadow-focus\)/);
    });
  });

  describe("desktop content top padding (#6367 WO-2)", () => {
    it("gives .content the same top padding as its sides on desktop, no xl override", () => {
      // The desktop .content rule must not override padding-block-start —
      // top padding should equal --rialto-space-lg, matching the sides,
      // instead of the taller --rialto-space-xl that pushed primary
      // content below the fold.
      const css = readFileSync(
        resolve(dirname(fileURLToPath(import.meta.url)), "DashboardLayout.module.css"),
        "utf-8"
      );
      const desktopContentRule = css.match(/\.content\s*\{([^}]*)\}/)?.[1] ?? "";
      expect(desktopContentRule).toMatch(/padding:\s*var\(--rialto-space-lg\)/);
      expect(desktopContentRule).not.toMatch(/padding-block-start/);
    });

    it("leaves the mobile .content padding override (--rialto-space-md) unchanged", () => {
      const css = readFileSync(
        resolve(dirname(fileURLToPath(import.meta.url)), "DashboardLayout.module.css"),
        "utf-8"
      );
      const mobileBlock = css.match(/@media[^{]*\{([\s\S]*)\}\s*$/)?.[1] ?? "";
      const mobileContentRule = mobileBlock.match(/\.content\s*\{([^}]*)\}/)?.[1] ?? "";
      expect(mobileContentRule).toMatch(/padding:\s*var\(--rialto-space-md\)/);
    });
  });

  describe("sidebar overflow (#7294)", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const rule = (file: string, selector: string) =>
      readFileSync(resolve(here, file), "utf-8").match(
        new RegExp(`${selector.replace(".", "\\.")}\\s*\\{([^}]*)\\}`)
      )?.[1] ?? "";

    it("lets the sidebar column shrink to the body so the nav list scrolls instead of clipping", () => {
      expect(rule("DashboardLayout.module.css", ".sidebarColumn")).toMatch(/min-height:\s*0/);
    });

    it("sizes the sidebar by flex inside the column, so the command hint stays visible", () => {
      const root = rule("DashboardSidebar.module.css", ".root");
      expect(root).toMatch(/flex:\s*1/);
      expect(root).toMatch(/min-height:\s*0/);
      expect(root).not.toMatch(/(^|[\s;])height:\s*100%/);
    });
  });

  it("keeps ChatPanel mounted after closing to preserve session state", async () => {
    vi.mocked(useVenueReadiness).mockReturnValue({
      status: "operational",
      completedSteps: ["onboarding", "operating-hours", "floor-plan"],
      nextStep: null,
      progress: 100,
    });
    renderLayout("/");

    const chatNav = screen.getByText("Chat panel");
    const user = userEvent.setup();

    await user.click(chatNav);
    expect(screen.getByTestId("chat-panel")).toBeInTheDocument();
    expect(
      screen.getByTestId("chat-panel").querySelector('[data-resource="reservation"]')
    ).not.toBeNull();

    await user.click(screen.getByText("Close chat"));

    // Closed through the panel's own `open` prop, which releases its focus trap
    // and scroll lock; hiding a still-open panel does not (#11237).
    expect(screen.getByTestId("chat-panel")).toHaveAttribute("data-open", "false");
    expect(screen.getByTestId("chat-panel").closest("[data-chat-wrapper]")).not.toHaveStyle({
      display: "none",
    });

    await user.click(screen.getByText("Chat panel"));

    expect(screen.getByTestId("chat-panel")).toHaveAttribute("data-open", "true");
  });

  it("passes contextLabel and screenContext to ChatPanel on /host for ContextChip (#12944)", async () => {
    vi.mocked(useVenueReadiness).mockReturnValue({
      status: "operational",
      completedSteps: ["onboarding", "operating-hours", "floor-plan"],
      nextStep: null,
      progress: 100,
    });
    renderLayout("/host");

    const user = userEvent.setup();
    await user.click(screen.getByText("Chat panel"));

    const panel = screen.getByTestId("chat-panel");
    expect(panel).toHaveAttribute("data-context-label", "Host Stand");
    expect(panel).toHaveAttribute("data-screen-context", JSON.stringify({ page: "host" }));
  });
});

describe("ROUTE_LABEL_KEYS covers the routes in main.tsx (ADR-048)", () => {
  const source = readFileSync(resolve(__dirname, "../main.tsx"), "utf8");
  const block = source.slice(
    source.indexOf('path: "availability"'),
    source.indexOf('path: "help/availability"')
  );
  // `map` only redirects to the hub, so it never shows a crumb.
  const declared = [...block.matchAll(/path: "([^"]+)"/g)]
    .map((m) => m[1]!)
    .filter((p) => p !== "map");

  it("labels every availability child route", () => {
    expect(declared.length).toBeGreaterThan(8);
    for (const path of declared) {
      const key = path.replace(/:\w+/g, "*");
      const known =
        key in ROUTE_LABEL_KEYS ||
        `availability/${key}` in ROUTE_LABEL_KEYS ||
        // `floor-plans/:id` is a record under a section that names itself.
        key.startsWith("floor-plans");
      expect(known, `no label for availability/${path}`).toBe(true);
    }
  });

  it("has no label for an availability route that does not exist", () => {
    const children = Object.keys(ROUTE_LABEL_KEYS).filter((k) =>
      ["seasonal/", "special-dates/"].some((p) => k.startsWith(p))
    );
    for (const key of children) {
      const path = key.replace("*", ":");
      expect(
        declared.some((d) => d.replace(/:\w+/g, "*") === key) || path === key,
        `label ${key} has no route`
      ).toBe(true);
    }
  });
});

describe("ROUTE_LABEL_KEYS covers every static segment of every DashboardLayout route (#12429)", () => {
  // The previous describe block only walks the nested "availability" children. "events", "host"
  // and "help" are direct children of DashboardLayout and slipped past it entirely, so this walks
  // every route declared between the DashboardLayout outlet's first child and its catch-all.
  const source = readFileSync(resolve(__dirname, "../main.tsx"), "utf8");
  const topLevelStart = source.indexOf('path: "timeline"');
  const availabilityStart = source.indexOf('path: "availability"');
  const availabilityChildrenStart = source.indexOf("children: [", availabilityStart);
  const helpStart = source.indexOf('path: "help/availability"');
  const catchAllStart = source.indexOf('path: "*"');
  // Everything up to the availability route's own children, then everything after them, up to
  // (not including) the catch-all "Page not found" route.
  const topLevelBlock =
    source.slice(topLevelStart, availabilityChildrenStart) + source.slice(helpStart, catchAllStart);
  const declaredTopLevelPaths = [...topLevelBlock.matchAll(/path: "([^"]+)"/g)].map((m) => m[1]!);
  // The slice the block above skips: the "availability" route's own children. AC3 ("A test walks
  // the route table in main.tsx and fails when a static route segment has no label") is not
  // limited to top-level routes, so this file's own drift test must cover them too, rather than
  // relying on the separate ADR-048 describe block above to catch a gap here (#12429).
  const availabilityChildrenBlock = source.slice(availabilityChildrenStart, helpStart);
  const declaredAvailabilityChildPaths = [...availabilityChildrenBlock.matchAll(/path: "([^"]+)"/g)]
    .map((m) => m[1]!)
    .filter((p) => p !== "map"); // retired: redirects to the hub, never shows a crumb (#10032)

  it("found every availability child route", () => {
    expect(declaredAvailabilityChildPaths.length).toBeGreaterThan(8);
    expect(declaredAvailabilityChildPaths).toContain("hours");
    expect(declaredAvailabilityChildPaths).toContain("seasonal/new");
  });

  it("found every direct child route of DashboardLayout", () => {
    // Guards the scrape itself: a main.tsx refactor that moves these markers should fail loudly
    // here instead of silently checking zero routes.
    expect(declaredTopLevelPaths.length).toBeGreaterThan(15);
    expect(declaredTopLevelPaths).toContain("events");
    expect(declaredTopLevelPaths).toContain("host");
    expect(declaredTopLevelPaths).toContain("help/availability");
  });

  it('labels every static top-level route segment, so none reads "Page not found"', () => {
    // routeLabel() falls back to "Page not found" only when a segment has no parent (the
    // top-level case). A nested static segment instead falls back to "Details" — intended for
    // record pages — so only the first segment of each declared route is checked here.
    for (const routePath of declaredTopLevelPaths) {
      const segment = routePath.split("/")[0]!;
      if (segment.startsWith(":")) continue; // a record id, not a static segment
      expect(segment in ROUTE_LABEL_KEYS, `no label for the top-level "${segment}" segment`).toBe(
        true
      );
    }
  });

  it('labels every static segment of every availability child route, so none reads "Details"', () => {
    // Mirrors routeLabel()'s own nested lookup: a segment's label lives under `${parent}/${segment}`
    // first, then as a bare key. Walks each declared path's static segments in order, treating
    // "availability" as the first parent and each prior static segment as the next one's parent —
    // e.g. "seasonal/new" checks "seasonal" under "availability", then "new" under "seasonal".
    for (const routePath of declaredAvailabilityChildPaths) {
      let parent = "availability";
      for (const segment of routePath.split("/")) {
        if (segment.startsWith(":")) break; // a record id, not a static segment
        const labeled = `${parent}/${segment}` in ROUTE_LABEL_KEYS || segment in ROUTE_LABEL_KEYS;
        expect(
          labeled,
          `no label for the "${segment}" segment under "${parent}" (availability/${routePath})`
        ).toBe(true);
        parent = segment;
      }
    }
  });
});

describe("DashboardLayout docked sidecar, presence, Cmd+J, and launch handoff (#13633)", () => {
  const mockDockedMedia = (matches: boolean) => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          matches: query === "(min-width: 1024px)" ? matches : false,
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as MediaQueryList
    );
  };

  beforeEach(() => {
    window.localStorage.clear();
    mockDockedMedia(true);
    vi.mocked(useAuth).mockReturnValue({
      signIn: vi.fn(),
      signOut: vi.fn(),
      accessToken: "test-token",
    } as unknown as ReturnType<typeof useAuth>);
    vi.mocked(useAccessToken).mockReturnValue({
      accessToken: "test-token",
      refreshError: null,
    });
    vi.mocked(useVenueReadiness).mockReturnValue({
      status: "operational",
      completedSteps: ["onboarding", "operating-hours", "floor-plan"],
      nextStep: null,
      progress: 100,
    });
  });

  const renderDockedLayout = (initialPath = "/timeline") => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[initialPath]}>
          <Routes>
            <Route path="/" element={<DashboardLayout />}>
              <Route path="timeline" element={<Link to="/guests">Go to guests</Link>} />
              <Route path="guests" element={<div>Guests Content</div>} />
              <Route path="chat" element={<ChatPage />} />
              <Route path="unknown-route" element={<div>Unknown Page</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
  };

  it("toggles docked ChatPanel via Cmd+J / Ctrl+J, persists open state, and expands to /chat", async () => {
    const user = userEvent.setup();
    renderDockedLayout("/timeline");

    expect(screen.queryByTestId("chat-panel")).not.toBeInTheDocument();

    await user.keyboard("{Control>}j{/Control}");
    const panel = await screen.findByTestId("chat-panel");
    expect(panel).toHaveAttribute("data-open", "true");
    expect(panel).toHaveAttribute("data-mode", "docked");
    expect(window.localStorage.getItem("hospitality-chat-open")).toBe("true");

    await user.click(screen.getByRole("button", { name: "Expand chat" }));
    expect(screen.getByRole("heading", { name: "Chat" })).toBeInTheDocument();
    expect(window.localStorage.getItem("hospitality-chat-open")).toBe("false");
  });

  it("uses modal mode on viewports narrower than 1024px", async () => {
    mockDockedMedia(false);
    const user = userEvent.setup();
    renderDockedLayout("/timeline");

    await user.keyboard("{Control>}j{/Control}");
    const panel = await screen.findByTestId("chat-panel");
    expect(panel).toHaveAttribute("data-mode", "modal");
  });

  it("surfaces background pending approval counts on both the side nav and the panel toggle", async () => {
    const user = userEvent.setup();
    renderDockedLayout("/timeline");

    await user.keyboard("{Control>}j{/Control}");
    await user.click(screen.getByRole("button", { name: "Emit pending agent state" }));

    expect(screen.getByTestId("chat-pending-badge")).toHaveTextContent("2");
    expect(screen.getByTestId("chat-toggle-badge")).toHaveTextContent("2");
    // Named by its content, so the name always holds the words and count it shows (WCAG 2.5.3).
    const toggle = screen.getByRole("button", { name: "Chat panel 2 pending approvals" });
    expect(toggle).not.toHaveAttribute("aria-label");
  });

  // The nav list links to pages; the panel has its own toggle (#15209).
  it("goes to the chat page from the side nav, and toggles the panel from the top bar", async () => {
    const user = userEvent.setup();
    renderDockedLayout("/timeline");
    const toggle = screen.getByRole("button", { name: "Chat panel" });
    expect(toggle).toHaveTextContent("Chat panel");
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("chat-panel")).toHaveAttribute("data-open", "true");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await user.click(screen.getByRole("button", { name: "Chat" }));
    expect(screen.getByRole("heading", { level: 1, name: "Chat" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Chat" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("button", { name: "Chat panel" })).not.toBeInTheDocument();
  });

  it("lists the chat page and the panel in the command palette, but no panel on the page", () => {
    const paletteActions = () =>
      vi
        .mocked(useCommandPalette)
        .mock.lastCall![0].sections.flatMap((s) => s.items)
        .filter((i) => i.id.startsWith("chat"))
        .map((i) => [i.id, i.action.type]);
    const { unmount } = renderDockedLayout("/timeline");
    expect(paletteActions()).toEqual([
      ["chat", "route"],
      ["chat-panel", "chat"],
    ]);
    unmount();
    renderDockedLayout("/chat");
    expect(paletteActions()).toEqual([["chat", "route"]]);
  });

  it("opens chat pre-seeded from launchChat and reverts to live ContextChip on navigation", async () => {
    const user = userEvent.setup();
    renderDockedLayout("/timeline");

    // Dispatches a window event the layout answers with a state update.
    act(() => {
      launchChat({
        prompt: "We are 4 covers over cap. What should we adjust?",
        contextLabel: "Before service · 4 covers over your pacing cap",
        nudge: { signal: "overbooking", count: 4, serviceKey: "2026-12-25:v1" },
      });
    });

    const panel = await screen.findByTestId("chat-panel");
    expect(panel).toHaveAttribute("data-open", "true");
    expect(panel).toHaveAttribute(
      "data-draft-seed",
      "We are 4 covers over cap. What should we adjust?"
    );
    expect(panel).toHaveAttribute(
      "data-context-label",
      "Before service · 4 covers over your pacing cap"
    );

    await user.click(screen.getByRole("link", { name: "Go to guests" }));
    expect(screen.getByTestId("chat-panel")).toHaveAttribute("data-context-label", "Guests");
    expect(screen.getByTestId("chat-panel")).toHaveAttribute("data-draft-seed", "");
  });

  it("updates welcome copy on navigation and falls back for unknown routes (#13674)", async () => {
    const user = userEvent.setup();
    renderDockedLayout("/timeline");
    await user.keyboard("{Control>}j{/Control}");

    const timelineWelcome = JSON.parse(
      screen.getByTestId("chat-panel").getAttribute("data-welcome") || "{}"
    ) as { title?: string; description?: string };
    expect(timelineWelcome.title).toBe("What's happening on the timeline?");

    await user.click(screen.getByRole("link", { name: "Go to guests" }));
    const guestsWelcome = JSON.parse(
      screen.getByTestId("chat-panel").getAttribute("data-welcome") || "{}"
    ) as { title?: string; description?: string };
    expect(guestsWelcome.title).toBe("Looking up a guest?");
    expect(guestsWelcome.title).not.toBe(timelineWelcome.title);
    expect(guestsWelcome.description).toMatch(/VIP arrivals/i);
  });

  it("uses the general hospitality welcome fallback on a route without chat page context (#13674)", async () => {
    const user = userEvent.setup();
    renderDockedLayout("/unknown-route");
    await user.keyboard("{Control>}j{/Control}");

    const fallbackWelcome = JSON.parse(
      screen.getByTestId("chat-panel").getAttribute("data-welcome") || "{}"
    ) as { title?: string; description?: string };
    expect(fallbackWelcome.title).toBe("How can I help tonight?");
    expect(fallbackWelcome.description).toMatch(/reservations/i);
    expect(fallbackWelcome.description).toMatch(/guests/i);
  });
});
