import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { MemoryRouter, Route, Routes } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  getById: vi.fn(),
  create: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("../hooks/useApiClient.js", () => ({
  useApiClient: vi.fn(() => ({ menus: api })),
}));
vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: vi.fn(() => ({
    selectedVenueId: "v1",
    selectedVenue: { id: "v1", ianaTimezone: "America/Toronto", currencyCode: "CAD" },
  })),
}));

import { MenusPage } from "./MenusPage.js";
import { useVenue } from "../contexts/VenueContext.js";

const menu = (id: string, name: string, slug: string, status: string) => ({
  id,
  venueId: "v1",
  name,
  slug,
  description: null,
  status,
  displayOrder: 0,
  createdAt: "2026-10-18T00:00:00Z",
  updatedAt: "2026-10-18T00:00:00Z",
});

function renderAt(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/menus" element={<MenusPage />} />
          <Route path="/menus/:menuId" element={<MenusPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...view, queryClient };
}

describe("MenusPage", () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset());
    vi.mocked(useVenue).mockReturnValue({
      selectedVenueId: "v1",
      selectedVenue: { id: "v1", ianaTimezone: "America/Toronto", currencyCode: "CAD" },
    } as ReturnType<typeof useVenue>);
    api.list.mockResolvedValue([
      menu("m1", "Dinner", "dinner", "ACTIVE"),
      menu("m2", "Brunch", "brunch", "DRAFT"),
    ]);
    api.create.mockResolvedValue(menu("m3", "Late Night", "late-night", "DRAFT"));
    api.delete.mockResolvedValue(undefined);
  });

  it("lists the venue's menus with status and edit links", async () => {
    renderAt("/menus");

    expect(await screen.findByText("Dinner")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Draft")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit Dinner" })).toHaveAttribute("href", "/menus/m1");
    expect(api.list).toHaveBeenCalledWith("v1");
  });

  it("offers one New menu button when there are no menus (#15349)", async () => {
    api.list.mockResolvedValue([]);
    renderAt("/menus");

    expect(await screen.findByText("No menus yet")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "New menu" })).toHaveLength(1);
  });

  it("shows a retryable error when the list fails to load", async () => {
    api.list.mockRejectedValue(new Error("down"));
    renderAt("/menus");

    expect(await screen.findByRole("alert")).toHaveTextContent("Menus not loaded.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("creates a menu, deriving the slug from the name", async () => {
    const user = userEvent.setup();
    renderAt("/menus");
    await screen.findByText("Dinner");

    await user.click(screen.getByRole("button", { name: "New menu" }));
    await user.type(screen.getByLabelText("Name"), "Late Night");
    expect(screen.getByLabelText("URL slug")).toHaveValue("late-night");
    await user.click(screen.getByRole("button", { name: "Create menu" }));

    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith("v1", {
        name: "Late Night",
        slug: "late-night",
        status: "DRAFT",
      })
    );
  });

  it("drops apostrophes from the suggested slug (#15632)", async () => {
    const user = userEvent.setup();
    renderAt("/menus");
    await screen.findByText("Dinner");

    await user.click(screen.getByRole("button", { name: "New menu" }));
    await user.type(screen.getByLabelText("Name"), "New Year's Eve");

    expect(screen.getByLabelText("URL slug")).toHaveValue("new-years-eve");
  });

  it("blocks creation while the slug is invalid", async () => {
    const user = userEvent.setup();
    renderAt("/menus");
    await screen.findByText("Dinner");

    await user.click(screen.getByRole("button", { name: "New menu" }));
    await user.type(screen.getByLabelText("Name"), "Late Night");
    const slug = screen.getByLabelText("URL slug");
    await user.clear(slug);
    await user.type(slug, "Not Valid!");

    expect(screen.getByRole("button", { name: "Create menu" })).toBeDisabled();
  });

  it("deletes a menu only after confirmation", async () => {
    renderAt("/menus");

    fireEvent.click(await screen.findByRole("button", { name: "Delete Brunch" }));
    expect(api.delete).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith("v1", "m2"));
  });

  it("opens the editor for /menus/:menuId", async () => {
    api.getById.mockResolvedValue({
      ...menu("m1", "Dinner", "dinner", "ACTIVE"),
      sections: [],
    });
    renderAt("/menus/m1");

    expect(await screen.findByLabelText("URL slug")).toHaveValue("dinner");
    // The breadcrumb is the way back (ADR-046); the page header carries no Back link.
    expect(screen.queryByRole("link", { name: "All menus" })).toBeNull();
    expect(api.getById).toHaveBeenCalledWith("v1", "m1");
  });

  it("names an active menu, puts its dishes first and links to the page guests see", async () => {
    vi.mocked(useVenue).mockReturnValue({
      selectedVenueId: "v1",
      selectedVenue: {
        id: "v1",
        slug: "oak-table",
        ianaTimezone: "America/Toronto",
        currencyCode: "CAD",
      },
    } as ReturnType<typeof useVenue>);
    api.getById.mockResolvedValue({ ...menu("m1", "Dinner", "dinner", "ACTIVE"), sections: [] });
    renderAt("/menus/m1");

    expect(await screen.findByRole("heading", { level: 1, name: "Dinner" })).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "View as a guest (opens in a new tab)" })
    ).toHaveAttribute("href", expect.stringMatching(/\/menu\/oak-table\/dinner$/));
    const dishes = screen.getByRole("heading", { name: "Sections" });
    expect(dishes.compareDocumentPosition(screen.getByLabelText("URL slug"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  });

  it("offers no guest link for a menu guests cannot open", async () => {
    api.getById.mockResolvedValue({ ...menu("m2", "Brunch", "brunch", "DRAFT"), sections: [] });
    renderAt("/menus/m2");

    expect(await screen.findByRole("heading", { level: 1, name: "Brunch" })).toBeInTheDocument();
    expect(screen.getAllByText("Draft").length).toBeGreaterThan(1); // the header's, and the form's
    expect(screen.queryByRole("link", { name: /View as a guest/ })).toBeNull();
  });

  it("drops the name, status and guest link of a menu that was deleted meanwhile", async () => {
    vi.mocked(useVenue).mockReturnValue({
      selectedVenueId: "v1",
      selectedVenue: {
        id: "v1",
        slug: "oak-table",
        ianaTimezone: "America/Toronto",
        currencyCode: "CAD",
      },
    } as ReturnType<typeof useVenue>);
    api.getById.mockResolvedValueOnce({
      ...menu("m1", "Dinner", "dinner", "ACTIVE"),
      sections: [],
    });
    const { queryClient } = renderAt("/menus/m1");
    await screen.findByRole("heading", { level: 1, name: "Dinner" });

    api.getById.mockRejectedValue(Object.assign(new Error("gone"), { statusCode: 404 }));
    await act(() => queryClient.refetchQueries());

    expect(await screen.findByRole("heading", { level: 1, name: "Menus" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /View as a guest/ })).toBeNull();
  });

  it("passes axe on the list", async () => {
    const { container } = renderAt("/menus");
    await screen.findByText("Dinner");

    const results = await axe(container, { rules: { "color-contrast": { enabled: false } } });

    expect(results.violations).toEqual([]);
  });

  it("resets open create form when selectedVenueId changes and disables buttons while submitting", async () => {
    const { useVenue } = await import("../contexts/VenueContext.js");
    const mockedUseVenue = vi.mocked(useVenue);
    let resolveCreate!: (value: ReturnType<typeof menu>) => void;
    api.create.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        })
    );
    const user = userEvent.setup();
    const { rerender } = renderAt("/menus");

    await user.click(await screen.findByRole("button", { name: "New menu" }));
    await user.type(screen.getByLabelText("Name"), "Brunch");
    await user.click(screen.getByRole("button", { name: "Create menu" }));

    expect(screen.getByRole("button", { name: "Create menu" })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();

    mockedUseVenue.mockReturnValue({
      selectedVenueId: "v2",
      selectedVenue: { id: "v2", ianaTimezone: "America/Toronto", currencyCode: "CAD" },
    } as ReturnType<typeof useVenue>);
    rerender(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={["/menus"]}>
          <Routes>
            <Route path="/menus" element={<MenusPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "New menu" })).not.toBeInTheDocument()
    );
    resolveCreate(menu("m9", "Brunch", "brunch", "DRAFT"));
  });

  it("ignores synchronous double-submit while creating a menu", async () => {
    const resolvers: Array<(value: ReturnType<typeof menu>) => void> = [];
    api.create.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        })
    );
    const user = userEvent.setup();
    renderAt("/menus");
    await screen.findByText("Dinner");

    await user.click(screen.getByRole("button", { name: "New menu" }));
    await user.type(screen.getByLabelText("Name"), "Late Night");
    const btn = screen.getByRole("button", { name: "Create menu" });
    act(() => {
      btn.click();
      btn.click();
    });

    await waitFor(() => expect(api.create.mock.calls.length).toBeGreaterThanOrEqual(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(api.create).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!(menu("m3", "Late Night", "late-night", "DRAFT"));
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "New menu" })).toBeEnabled());

    await user.click(screen.getByRole("button", { name: "New menu" }));
    await user.type(screen.getByLabelText("Name"), "Drinks");
    await user.click(screen.getByRole("button", { name: "Create menu" }));
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
  });

  it("ignores synchronous double-click while confirming menu deletion", async () => {
    const resolvers: Array<() => void> = [];
    api.delete.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve);
        })
    );
    renderAt("/menus");

    fireEvent.click(await screen.findByRole("button", { name: "Delete Brunch" }));
    const confirmBtn = await screen.findByRole("button", { name: "Delete" });
    act(() => {
      confirmBtn.click();
      confirmBtn.click();
    });

    await waitFor(() => expect(api.delete.mock.calls.length).toBeGreaterThanOrEqual(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(api.delete).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!();
    });

    fireEvent.click(screen.getByRole("button", { name: "Delete Dinner" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledTimes(2));
  });

  it("opens New menu in a dialog, not an inline panel (ADR-107)", async () => {
    const user = userEvent.setup();
    renderAt("/menus");
    await screen.findByText("Dinner");

    expect(screen.queryByRole("dialog", { name: "New menu" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "New menu" }));
    expect(screen.getByRole("dialog", { name: "New menu" })).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toBeVisible();
  });
});
