import type * as RialtoModule from "@mattbutlerengineering/rialto";
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import type { AuthGate } from "@mbe/auth/react";
import { genRoutes } from "./routes.js";

vi.mock("@mbe/auth/react", () => ({
  useAuth: vi.fn(),
  useAuthGate: vi.fn(),
  signinReturnTo: vi.fn(),
}));

vi.mock("@mattbutlerengineering/rialto", async () => ({
  EmptyState: (await vi.importActual<typeof RialtoModule>("@mattbutlerengineering/rialto"))
    .EmptyState,
  Stack: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Text: ({ children, as: As = "span" }: { children: ReactNode; as?: "span" | "h1" }) => (
    <As>{children}</As>
  ),
  Heading: ({ children, level = 2 }: { children?: ReactNode; level?: number }) => {
    const Tag = `h${level}` as "h1";
    return <Tag>{children}</Tag>;
  },
  Spinner: () => null,
  Button: ({ children, onClick }: { children: ReactNode; onClick?: () => void }) => (
    <button onClick={onClick}>{children}</button>
  ),
  GlobalNav: () => (
    <nav aria-label="Global">
      <a href="/">MBE</a>
    </nav>
  ),
  Footer: () => <footer>footer</footer>,
  useTheme: () => ({ theme: "dark", toggleTheme: vi.fn() }),
}));

vi.mock("./components/LoginLanding.js", () => ({
  LoginLanding: () => <div data-testid="login-landing" />,
}));

vi.mock("./pages/PlaygroundPage.js", () => ({
  PlaygroundPage: () => <div data-testid="playground" />,
}));

vi.mock("./pages/SharedSpecPage.js", () => ({
  SharedSpecPage: () => <div data-testid="shared-spec" />,
}));

import { useAuth, useAuthGate, signinReturnTo } from "@mbe/auth/react";

const mockUseAuth = useAuth as unknown as Mock;
const mockUseAuthGate = useAuthGate as unknown as Mock;
const mockSigninReturnTo = signinReturnTo as unknown as Mock;

function renderAt(path: string, gate: AuthGate) {
  cleanup();
  mockUseAuthGate.mockReturnValue(gate);
  window.history.replaceState({}, "", path);
  const router = createMemoryRouter(genRoutes, {
    basename: "/gen",
    initialEntries: [path],
  });
  return render(<RouterProvider router={router} />);
}

describe("gen routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue({ signIn: vi.fn(), signOut: vi.fn(), user: null });
    mockSigninReturnTo.mockReturnValue("/");
  });

  afterEach(() => {
    window.history.replaceState({}, "", "/");
  });

  it("shows the signed-out landing at /gen and the callback, not a not-found page", async () => {
    renderAt("/gen", { phase: "signed-out", afterSignOut: false });
    expect(screen.getByTestId("login-landing")).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Page not found" })).toBeNull();

    renderAt("/gen/", { phase: "signed-out", afterSignOut: false });
    expect(screen.getAllByTestId("login-landing").length).toBeGreaterThan(0);

    renderAt("/gen/callback", { phase: "signed-out", afterSignOut: true });
    expect(screen.getAllByTestId("login-landing").length).toBeGreaterThan(0);
    expect(screen.queryByRole("heading", { name: "Page not found" })).toBeNull();
  });

  it("shows a not-found page for an unknown path while signed out", async () => {
    renderAt("/gen/does-not-exist", { phase: "signed-out", afterSignOut: false });
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeDefined();
    expect(screen.queryByTestId("login-landing")).toBeNull();
    expect(screen.getByRole("link", { name: "Back to Gen" }).getAttribute("href")).toBe("/gen");
  });

  it("does not treat history, templates, or settings as routes", async () => {
    for (const segment of ["history", "templates", "settings"]) {
      renderAt(`/gen/${segment}`, { phase: "signed-out", afterSignOut: false });
      expect(await screen.findByRole("heading", { name: "Page not found" })).toBeDefined();
    }
  });

  it("keeps a trailing slash on the callback and a shared spec", async () => {
    renderAt("/gen/callback/", { phase: "signed-out", afterSignOut: true });
    expect(screen.getByTestId("login-landing")).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Page not found" })).toBeNull();

    renderAt("/gen/s/abc123/", { phase: "signed-out", afterSignOut: false });
    expect(await screen.findByTestId("shared-spec")).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Page not found" })).toBeNull();
  });

  it("keeps a shared spec reachable while signed out", async () => {
    renderAt("/gen/s/abc123", { phase: "signed-out", afterSignOut: false });
    expect(await screen.findByTestId("shared-spec")).toBeDefined();
    expect(screen.queryByTestId("login-landing")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Page not found" })).toBeNull();
  });

  it("keeps the playground, callback, and shared spec for a signed-in visitor", async () => {
    renderAt("/gen", { phase: "ready" });
    expect(await screen.findByTestId("playground")).toBeDefined();

    renderAt("/gen/s/abc123", { phase: "ready" });
    expect(await screen.findByTestId("shared-spec")).toBeDefined();

    renderAt("/gen/callback", { phase: "ready" });
    expect(await screen.findByTestId("playground")).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Page not found" })).toBeNull();
  });

  it("shows not-found instead of the playground for an unknown path while signed in", async () => {
    renderAt("/gen/does-not-exist", { phase: "ready" });
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeDefined();
    expect(screen.queryByTestId("playground")).toBeNull();
  });

  it("shows not-found instead of the session-expired screen for an unknown path", async () => {
    renderAt("/gen/does-not-exist", { phase: "expired" });
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeDefined();
    expect(screen.queryByText("Session expired")).toBeNull();
  });
});
