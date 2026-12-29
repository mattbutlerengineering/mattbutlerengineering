/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { identityOf } from "../resource-identity/registry.js";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, act, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { FloorPlansPage } from "./FloorPlansPage.js";
import { ApiClientError } from "@mbe/api-client";
import { ERROR_COPY } from "../lib/describe-api-error.js";
import { useNavigate } from "react-router";
import { useVenue } from "../contexts/VenueContext.js";

vi.mock("react-router", async () => ({
  ...(await vi.importActual("react-router")),
  useNavigate: vi.fn(),
}));

const { mockFloorPlansList, mockFloorPlansClone, mockFloorPlansCreate, mockFloorPlansDelete } =
  vi.hoisted(() => ({
    mockFloorPlansList: vi.fn(),
    mockFloorPlansClone: vi.fn(),
    mockFloorPlansCreate: vi.fn(),
    mockFloorPlansDelete: vi.fn(),
  }));

vi.mock("../hooks/useApiClient.js", () => ({
  useApiClient: vi.fn(() => ({
    floorPlans: {
      list: mockFloorPlansList,
      clone: mockFloorPlansClone,
      create: mockFloorPlansCreate,
      delete: mockFloorPlansDelete,
    },
  })),
}));

vi.mock("../contexts/VenueContext.js", () => ({ useVenue: vi.fn() }));
vi.mock("../components/PageHeader", () => ({
  PageHeader: ({ title, aside }: any) => (
    <div data-testid="page-header">
      {title}
      {aside}
    </div>
  ),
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

vi.mock("../components/ErrorRetryBanner", () => ({
  // Mirrors the real component: `Alert variant="error"` carries `role="alert"`, so it's a visible,
  // assertive-announced element — never a clipped/off-screen live region.
  ErrorRetryBanner: ({ title, error, onRetry, onDismiss }: any) => (
    <div role="alert" data-testid="error-banner">
      <strong>{title}</strong>
      {error}
      {onRetry && <button onClick={onRetry}>Retry</button>}
      {onDismiss && <button onClick={onDismiss}>Dismiss</button>}
    </div>
  ),
}));
vi.mock("../components/floor-plan", () => ({
  createFloorPlanFromTemplate: (api: any, request: any) => api.floorPlans.create(request),
  NewFloorPlanDialog: ({ onClose, onCreated, onCreate }: any) => (
    <div data-testid="new-dialog">
      <button onClick={onClose}>Close</button>
      <button
        onClick={() => {
          onCreate({ name: "Test Plan", venueId: "v1" }).then(onCreated, () => undefined);
        }}
      >
        Create
      </button>
    </div>
  ),
}));
vi.mock("./FloorPlansPage.module.css", () => ({
  default: {
    container: "container",
    header: "header",
    cardGrid: "cardGrid",
    card: "card",
    cardOpenButton: "cardOpenButton",
    cardPreview: "cardPreview",
    cardPreviewIcon: "pi",
    cardBody: "cardBody",
    cardActions: "cardActions",
    cardMeta: "cardMeta",
    cardName: "cardName",
    cardDetails: "cardDetails",
  },
}));

vi.mock("@mattbutlerengineering/rialto", () => ({
  // ResourceChip resolves its glyph through getIcon; no glyph is fine here.
  getIcon: () => undefined,
  Badge: ({ children }: any) => <span data-testid="badge">{children}</span>,
  Button: ({ children, onClick, disabled, variant, size, ...rest }: any) => (
    <button
      onClick={onClick}
      disabled={disabled}
      data-variant={variant}
      data-size={size}
      aria-label={rest["aria-label"]}
      aria-describedby={rest["aria-describedby"]}
    >
      {children}
    </button>
  ),
  ConfirmDialog: ({ open, title, description, confirmLabel, onConfirm, onCancel }: any) =>
    open ? (
      <div role="alertdialog" aria-label={title}>
        <p>{description}</p>
        <button onClick={onCancel}>Cancel</button>
        <button onClick={onConfirm}>{confirmLabel}</button>
      </div>
    ) : null,
  EmptyState: ({ heading, description, action }: any) => (
    <div data-testid="empty-state">
      <span>{heading}</span>
      <span>{description}</span>
      {action}
    </div>
  ),
  Skeleton: () => <div data-testid="skeleton" />,
  SkeletonGroup: ({ children }: any) => <div data-testid="skeleton-group">{children}</div>,
  VisuallyHidden: ({ children, ...rest }: any) => <span {...rest}>{children}</span>,
  Text: ({ children, truncate, title, className, ...rest }: any) => (
    <span
      id={rest.id}
      className={className}
      title={title}
      data-rialto-truncate={truncate ? "true" : undefined}
      data-truncate={rest["data-truncate"]}
    >
      {children}
    </span>
  ),
}));

// Wrap with QueryClientProvider since useFloorPlans uses useQuery
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client: queryClient }, children);
  }
  return { Wrapper, queryClient };
}

/* ── Test data ───────────────────────────────── */

const mockFloorPlan = {
  id: "fp-1",
  name: "Main Dining",
  tables: [{ id: "t1" }, { id: "t2" }],
  isActive: true,
  updatedAt: "2026-01-15T10:00:00Z",
};

const mockFloorPlan2 = {
  id: "fp-2",
  name: "Patio",
  tables: [{ id: "t3" }],
  isActive: false,
  updatedAt: "2026-02-20T14:00:00Z",
};

/* ── Helpers ─────────────────────────────────── */

const mockNavigate = vi.fn();

function Address() {
  return <span data-testid="address">{useLocation().search}</span>;
}

function renderPage(entry = "/") {
  const { Wrapper, queryClient } = createWrapper();
  const view = render(
    <Wrapper>
      <MemoryRouter initialEntries={[entry]}>
        <Address />
        <FloorPlansPage />
      </MemoryRouter>
    </Wrapper>
  );
  return { ...view, queryClient };
}

describe("FloorPlansPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useNavigate).mockReturnValue(mockNavigate);
    vi.mocked(useVenue).mockReturnValue({
      selectedVenueId: "v1",
      venues: [{ id: "v1", name: "Test Venue" }],
      selectVenue: vi.fn(),
      setVenueId: vi.fn(),
      isMultiVenue: false,
    } as any);
    mockFloorPlansList.mockResolvedValue({ data: [mockFloorPlan, mockFloorPlan2] });
  });

  it("opens the new plan form from a ?new=true link, once (#14935)", async () => {
    renderPage("/?new=true&keep=1");

    const dialog = await screen.findByTestId("new-dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));

    expect(screen.queryByTestId("new-dialog")).toBeNull();
    expect(screen.getByTestId("address")).toHaveTextContent("?keep=1");
  });

  it("does not leave the form's link behind a plan made from it, so Back can't reopen it (#14935)", async () => {
    mockFloorPlansCreate.mockResolvedValue(mockFloorPlan);
    renderPage("/?new=true");
    await screen.findByTestId("new-dialog");

    fireEvent.click(screen.getByText("Create"));

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith(`/availability/floor-plans/${mockFloorPlan.id}`, {
        replace: true,
      })
    );
  });

  it.each([
    ["was made", () => Promise.resolve(mockFloorPlan)],
    ["stopped partway", () => Promise.reject(serverError("POST", "/api/v1/tables"))],
  ])("re-reads the list when a new plan %s (#14331)", async (_, answer) => {
    mockFloorPlansList.mockResolvedValue({ data: [] });
    const invalidated = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    renderPage();
    const empty = await screen.findByTestId("empty-state");
    fireEvent.click(within(empty).getByRole("button"));
    mockFloorPlansCreate.mockImplementation(answer);
    expect(mockFloorPlansList).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("Create"));

    await waitFor(() => expect(mockFloorPlansList).toHaveBeenCalledTimes(2));
    // A template also brings tables, which booking forms list.
    expect(invalidated).toHaveBeenCalledWith({ queryKey: ["tables"] });
    invalidated.mockRestore();
  });

  it("shows loading skeleton initially", () => {
    mockFloorPlansList.mockReturnValue(new Promise(() => {}));
    renderPage();

    const skeletons = screen.getAllByTestId("skeleton");
    expect(skeletons.length).toBeGreaterThan(0);
    expect(screen.getByTestId("skeleton-group")).toBeDefined();
  });

  it("shows card grid after loading", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Main Dining")).toBeDefined();
    });
    expect(screen.getByText("Patio")).toBeDefined();
  });

  it("each floor plan card carries the Floor Plan chip and identity scope", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Main Dining")).toBeDefined();
    });
    const card = screen.getByText("Main Dining").closest("article")!;
    expect(card.getAttribute("data-identity")).toBe(identityOf("floorPlan").slot);
    expect(card.querySelector('[data-resource="floorPlan"]')).not.toBeNull();
  });

  it("each floor plan card draws the 4px identity edge in the Floor Plan hue (walk: it had a chip but no edge)", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Main Dining")).toBeDefined();
    });
    const card = screen.getByText("Main Dining").closest("article")!;
    expect(card.classList.contains("cardEdge")).toBe(true);
    const css = readFileSync(
      resolve(
        dirname(fileURLToPath(import.meta.url)),
        "../resource-identity/identity-edge.module.css"
      ),
      "utf-8"
    );
    const rule = /\.cardEdge::before\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toContain("var(--rialto-identity-edge, transparent)");
    expect(rule).toContain("inline-size: 4px");
    expect(css).toMatch(/@media \(forced-colors: active\)[\s\S]*\.cardEdge::before/);
  });

  it("each card shows name, table count, and updated date", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Main Dining")).toBeDefined();
    });

    expect(screen.getByText("2 tables")).toBeDefined();
    expect(screen.getByText("1 table")).toBeDefined();

    expect(screen.getByText("Updated 01/15/2026")).toBeDefined();
  });

  it("dates a change on the venue's day, not the UTC one (#14490)", async () => {
    vi.mocked(useVenue).mockReturnValue({
      selectedVenueId: "venue-1",
      selectedVenue: { ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
    } as unknown as ReturnType<typeof useVenue>);
    mockFloorPlansList.mockResolvedValue({
      data: [{ ...mockFloorPlan, updatedAt: "2026-01-16T01:00:00Z" }],
    });
    renderPage();

    expect(await screen.findByText("Updated 01/15/2026")).toBeInTheDocument();
  });

  it("truncates a 120-character plan name and meta lines, keeping the full value in title", async () => {
    const longName = "North Terrace Private Dining Room ".repeat(4).trim().slice(0, 120);
    expect(longName).toHaveLength(120);
    mockFloorPlansList.mockResolvedValue({
      data: [{ ...mockFloorPlan, name: longName }],
    });
    renderPage();

    const name = await screen.findByText(longName);
    expect(name.getAttribute("data-rialto-truncate")).toBe("true");
    expect(name.getAttribute("data-truncate")).not.toBeNull();
    expect(name.getAttribute("title")).toBe(longName);

    const updated = screen.getByText("Updated 01/15/2026");
    expect(updated.getAttribute("data-rialto-truncate")).toBe("true");
    expect(updated.getAttribute("title")).toBe("Updated 01/15/2026");
  });

  it("active floor plan shows Active badge", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Main Dining")).toBeDefined();
    });

    const badges = screen.getAllByTestId("badge");
    const activeBadge = badges.find((b) => b.textContent === "Active");
    expect(activeBadge).toBeDefined();
  });

  it("clicking card navigates to /availability/floor-plans/:id", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Main Dining")).toBeDefined();
    });

    const cardButton = screen.getByRole("button", { name: /^Main Dining\b/ });
    fireEvent.click(cardButton);

    expect(mockNavigate).toHaveBeenCalledWith("/availability/floor-plans/fp-1");
  });

  it("New Floor Plan button opens dialog", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Main Dining")).toBeDefined();
    });

    fireEvent.click(screen.getByText("New Floor Plan"));

    expect(screen.getByTestId("new-dialog")).toBeDefined();
  });

  it("New Floor Plan button disabled when no selectedVenueId", async () => {
    vi.mocked(useVenue).mockReturnValue({
      selectedVenueId: null,
      venues: [],
      selectVenue: vi.fn(),
      setVenueId: vi.fn(),
      isMultiVenue: false,
    } as any);

    renderPage();

    await waitFor(() => {
      const btn = screen.getByText("New Floor Plan");
      expect(btn).toBeDefined();
    });

    const btn = screen.getByText("New Floor Plan");
    expect(btn.closest("button")!.disabled).toBe(true);
  });

  it("clone button calls api.floorPlans.clone and navigates", async () => {
    const clonedPlan = {
      id: "fp-3",
      name: "Main Dining (Copy)",
      tables: [{ id: "t4" }],
      isActive: false,
      updatedAt: "2026-03-01T08:00:00Z",
    };
    mockFloorPlansClone.mockResolvedValue(clonedPlan);

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Main Dining")).toBeDefined();
    });

    const cloneBtn = screen.getByLabelText("Clone floor plan: Main Dining");
    await act(async () => {
      fireEvent.click(cloneBtn);
    });

    expect(mockFloorPlansClone).toHaveBeenCalledWith("fp-1");
    expect(mockNavigate).toHaveBeenCalledWith("/availability/floor-plans/fp-3");
  });

  it("disables Clone and blocks duplicate clicks while a clone is in flight, then recovers on error", async () => {
    let rejectClone!: (err: Error) => void;
    mockFloorPlansClone.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectClone = reject;
        })
    );

    renderPage();
    await waitFor(() => expect(screen.getByText("Main Dining")).toBeDefined());

    const cloneBtn = screen.getByLabelText("Clone floor plan: Main Dining") as HTMLButtonElement;
    // Dispatch two clicks inside one act() batch before React flushes cloneMutation.isPending.
    await act(async () => {
      cloneBtn.click();
      cloneBtn.click();
    });
    expect(mockFloorPlansClone).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(cloneBtn.disabled).toBe(true));

    await act(async () => {
      rejectClone(serverError("POST", "/api/v1/floor-plans/fp-1/clone"));
    });
    await waitFor(() => expect(cloneBtn.disabled).toBe(false));
  });

  it("keeps the plans on screen when a refresh fails (#14664)", async () => {
    const { queryClient } = renderPage();
    await screen.findByText("Main Dining");
    mockFloorPlansList.mockRejectedValue(serverError("GET", "/api/v1/floor-plans"));
    await act(() => queryClient.refetchQueries());

    expect(await screen.findByText("Couldn't load floor plans.")).toBeDefined();
    expect(screen.getByText("Main Dining")).toBeDefined();
  });

  it("clone error shows a visible alert, not just the sr-only live region", async () => {
    mockFloorPlansClone.mockRejectedValue(serverError("POST", "/api/v1/floor-plans/fp-1/clone"));

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Main Dining")).toBeDefined();
    });

    const cloneBtn = screen.getByLabelText("Clone floor plan: Main Dining");
    await act(async () => {
      fireEvent.click(cloneBtn);
    });

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toContain("Floor plan not cloned.");
      expect(alert.textContent).toContain(ERROR_COPY.serverError.detail);
      expect(alert.textContent).not.toContain("failed: 500");
    });

    // The sr-only live region is reserved for success announcements — it must not also
    // carry the failure text (that would make the visible alert redundant, not additive).
    const liveRegion = screen.getByRole("status");
    expect(liveRegion.textContent).not.toContain("Floor plan not cloned.");
  });

  it("does not nest a button inside another button (no nested-interactive violation)", async () => {
    const { container } = renderPage();

    await waitFor(() => {
      expect(screen.getByText("Main Dining")).toBeDefined();
    });

    const nestedButtons = container.querySelectorAll("button button");
    expect(nestedButtons.length).toBe(0);
  });

  it("shows empty state when no floor plans", async () => {
    mockFloorPlansList.mockResolvedValue({ data: [] });

    renderPage();

    await waitFor(() => {
      const empty = screen.getByTestId("empty-state");
      expect(empty).toBeDefined();
      expect(empty.textContent).toContain("No floor plans yet");
    });
  });

  it("empty state offers an action that opens the New Floor Plan dialog", async () => {
    mockFloorPlansList.mockResolvedValue({ data: [] });

    renderPage();

    await waitFor(() => {
      expect(screen.getByTestId("empty-state")).toBeDefined();
    });

    const empty = screen.getByTestId("empty-state");
    const actionButton = within(empty).getByRole("button");
    fireEvent.click(actionButton);

    expect(screen.getByTestId("new-dialog")).toBeDefined();
  });

  it("shows ErrorRetryBanner on fetch error", async () => {
    mockFloorPlansList.mockRejectedValue(serverError("GET", "/api/v1/floor-plans"));

    renderPage();

    await waitFor(() => {
      const banner = screen.getByTestId("error-banner");
      expect(banner.textContent).toContain("Couldn't load floor plans.");
      expect(banner.textContent).toContain(ERROR_COPY.serverError.detail);
      expect(banner.textContent).not.toContain("failed: 500");
    });
  });

  it("live region updates on clone success", async () => {
    const clonedPlan = {
      id: "fp-4",
      name: "Patio (Copy)",
      tables: [],
      isActive: false,
      updatedAt: "2026-03-10T12:00:00Z",
    };
    mockFloorPlansClone.mockResolvedValue(clonedPlan);

    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Patio")).toBeDefined();
    });

    const cloneBtn = screen.getByLabelText("Clone floor plan: Patio");
    await act(async () => {
      fireEvent.click(cloneBtn);
    });

    await waitFor(() => {
      const liveRegion = screen.getByRole("status");
      expect(liveRegion.textContent).toContain('Floor plan "Patio (Copy)" cloned successfully');
    });
  });

  describe("delete", () => {
    async function openDeleteFor(name: string) {
      renderPage();
      await waitFor(() => expect(screen.getByText(name)).toBeDefined());
      fireEvent.click(screen.getByLabelText(`Delete floor plan: ${name}`));
      return screen.getByRole("alertdialog", { name: `Delete ${name}?` });
    }

    it("confirms in a dialog named for the plan, then deletes it and refreshes the list", async () => {
      mockFloorPlansDelete.mockResolvedValue(undefined);
      const dialog = await openDeleteFor("Patio");
      expect(mockFloorPlansDelete).not.toHaveBeenCalled();

      mockFloorPlansList.mockResolvedValue({ data: [mockFloorPlan] });
      await act(async () => {
        fireEvent.click(within(dialog).getByText("Delete floor plan"));
      });

      expect(mockFloorPlansDelete).toHaveBeenCalledWith("fp-2");
      await waitFor(() => expect(screen.queryByText("Patio")).toBeNull());
      expect(screen.getByRole("status").textContent).toContain('Floor plan "Patio" deleted');
    });

    it("cancel closes the dialog without deleting", async () => {
      const dialog = await openDeleteFor("Patio");

      fireEvent.click(within(dialog).getByText("Cancel"));

      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(mockFloorPlansDelete).not.toHaveBeenCalled();
    });

    it("disables delete on the active plan and says why", async () => {
      renderPage();
      await waitFor(() => expect(screen.getByText("Main Dining")).toBeDefined());

      const button = screen.getByLabelText("Delete floor plan: Main Dining") as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      const reason = document.getElementById(button.getAttribute("aria-describedby")!);
      expect(reason?.textContent).toBe("Activate another floor plan before deleting this one.");
    });

    it("shows the server's reason in a visible alert when the delete is refused", async () => {
      mockFloorPlansDelete.mockRejectedValue(
        new ApiClientError(
          {
            type: "about:blank",
            title: "Conflict",
            status: 409,
            detail: "Activate another floor plan before deleting this one",
          },
          "DELETE"
        )
      );
      const dialog = await openDeleteFor("Patio");

      await act(async () => {
        fireEvent.click(within(dialog).getByText("Delete floor plan"));
      });

      await waitFor(() => {
        const alert = screen.getByRole("alert");
        expect(alert.textContent).toContain("Floor plan not deleted.");
        expect(alert.textContent).toContain("Activate another floor plan before deleting this one");
      });
      expect(screen.getByText("Patio")).toBeDefined();
    });
  });
});
