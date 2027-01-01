import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { DashboardLayout } from "./DashboardLayout.js";

// WCAG 2.5.3 Label in Name: the sidebar command-palette hint renders the visible text
// "<modifier> K Search"; its accessible name must contain those words in order.

vi.mock("../contexts/VenueContext.js", () => ({
  VenueProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useVenue: () => ({
    venues: [{ id: "v1", name: "Test Venue" }],
    selectedVenueId: "v1",
    selectedVenue: { id: "v1", name: "Test Venue" },
    setVenueId: vi.fn(),
    isLoading: false,
    isMultiVenue: false,
    venuesError: null,
    refetchVenues: vi.fn(),
  }),
}));

vi.mock("../hooks/useVenueReadiness.js", () => ({
  useVenueReadiness: vi.fn(() => ({
    status: "operational",
    completedSteps: [],
    nextStep: null,
    progress: 1,
  })),
}));

vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ signIn: vi.fn(), signOut: vi.fn(), accessToken: "t" }),
  useAccessToken: () => ({ accessToken: "t", refreshError: null }),
}));

vi.mock("../hooks/useSSESync.js", () => ({
  SSESyncProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useSSESync: vi.fn(() => ({ reconnect: vi.fn() })),
}));

vi.mock("../hooks/useArrivalAlerts.js", () => ({ useArrivalAlerts: vi.fn() }));
vi.mock("../hooks/useIsAdmin.js", () => ({ useIsAdmin: () => false }));
vi.mock("../hooks/useTables.js", () => ({
  useTables: () => ({ data: undefined }),
  useUpdateTableStatus: () => ({ mutateAsync: vi.fn() }),
  useStepTableStatusBack: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("../hooks/useRefreshingChatStream.js", () => ({
  useRefreshingChatStream: () => vi.fn(),
}));

function renderLayout() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={["/timeline"]}>
          <Routes>
            <Route path="/" element={<DashboardLayout />}>
              <Route path="timeline" element={<div>Timeline Content</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}

describe("DashboardLayout command-palette hint: label in name", () => {
  // Strict assertions, not axe: in jsdom axe's `label-content-name-mismatch` throws in its
  // icon-ligature probe (no canvas) and reports `incomplete`, so it can never fail here.
  it("keeps the visible words apart and names the button with exactly them", () => {
    const { container } = renderLayout();
    const hint = container.querySelector(".commandHint");
    expect(hint).not.toBeNull();
    // jsdom is not a Mac, so the modifier is "Ctrl".
    expect(hint?.textContent).toBe("Ctrl K Search");
    expect(hint).not.toHaveAttribute("aria-label");
    expect(hint).toHaveAccessibleName(/^Ctrl ?K Search$/);
  });

  // Button wraps its children in one span, so the button's own flex gap never reached the icon,
  // keycaps and label (#15200). They must share a flex row that owns the gap.
  it("spaces the icon, keycaps and label inside one flex row", () => {
    const { container } = renderLayout();
    const kbds = container.querySelectorAll(".commandHint kbd");
    expect(kbds).toHaveLength(2);
    const row = kbds[0]?.parentElement;
    expect(row).toHaveClass("commandHintContent");
    expect(kbds[1]?.parentElement).toBe(row);
    expect(row?.querySelector("svg, [data-glyph]")).not.toBeNull();
    expect(row?.textContent).toBe("Ctrl K Search");
  });

  // The row wrapper is a rialto Text (body), which sets text-primary; the hint's tertiary colour
  // and hover shift live on .commandHint, so the row must inherit them (#15217).
  it("makes the row inherit the hint's tertiary colour and hover shift", () => {
    const css = readFileSync(join(import.meta.dirname, "DashboardLayout.module.css"), "utf8");
    const rule = /\.commandHint\s+\.commandHintContent\s*\{([^}]*)\}/.exec(css);
    expect(rule?.[1]).toMatch(/color:\s*inherit/);
  });
});
