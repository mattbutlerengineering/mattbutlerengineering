import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router";
import { ShowcaseSidebar } from "./ShowcaseSidebar.js";
import type { NavSection, NavItem } from "../data/nav-sections.js";

const MOCK_SECTIONS: NavSection[] = [
  {
    label: "Forms",
    items: [
      { id: "button", label: "Button", path: "/components/button" },
      { id: "input", label: "Input", path: "/components/input" },
    ],
  },
  {
    label: "Data Display",
    items: [
      { id: "card", label: "Card", path: "/components/card" },
      { id: "table", label: "Table", path: "/components/table" },
    ],
  },
  {
    label: "Tokens",
    items: [{ id: "motion", label: "Motion", path: "/components/motion", comingSoon: true }],
  },
];

const MOCK_DEMO_PAGES: NavItem[] = [{ id: "sign-in", label: "Sign In", path: "/demos/login" }];

function renderSidebar(props: Partial<React.ComponentProps<typeof ShowcaseSidebar>> = {}) {
  const defaultProps = {
    sections: MOCK_SECTIONS,
    demoPages: MOCK_DEMO_PAGES,
    activePath: "/components/button",
    onNavigate: vi.fn(),
    ...props,
  };

  return render(
    <MemoryRouter>
      <ShowcaseSidebar {...defaultProps} />
    </MemoryRouter>
  );
}

describe("ShowcaseSidebar", () => {
  it("cross-fades to the page it opens where the browser can (ADR-075)", async () => {
    const startViewTransition = vi.fn((update: () => void) => {
      update();
      const done = Promise.resolve();
      return { ready: done, finished: done, updateCallbackDone: done, skipTransition: vi.fn() };
    });
    Object.assign(document, { startViewTransition });
    try {
      const sidebar = (
        <ShowcaseSidebar
          sections={MOCK_SECTIONS}
          demoPages={MOCK_DEMO_PAGES}
          activePath="/"
          onNavigate={vi.fn()}
        />
      );
      const router = createMemoryRouter([{ path: "*", element: sidebar }]);
      render(<RouterProvider router={router} />);
      fireEvent.click(screen.getByRole("link", { name: "Card" }));
      await waitFor(() => expect(router.state.location.pathname).toBe("/components/card"));
      expect(startViewTransition).toHaveBeenCalledOnce();
    } finally {
      Reflect.deleteProperty(document, "startViewTransition");
    }
  });

  beforeEach(() => {
    localStorage.clear();
  });

  it("renders all section labels", () => {
    renderSidebar();

    expect(screen.getByText("Forms")).toBeInTheDocument();
    expect(screen.getByText("Data Display")).toBeInTheDocument();
    expect(screen.getByText("Tokens")).toBeInTheDocument();
    expect(screen.getByText("Demos")).toBeInTheDocument();
  });

  it("renders nav items within sections", () => {
    renderSidebar();

    expect(screen.getByText("Button")).toBeInTheDocument();
    expect(screen.getByText("Input")).toBeInTheDocument();
    expect(screen.getByText("Card")).toBeInTheDocument();
    expect(screen.getByText("Table")).toBeInTheDocument();
  });

  it("renders coming soon items with badge", () => {
    renderSidebar();

    expect(screen.getByText("Motion")).toBeInTheDocument();
    expect(screen.getByText("coming soon")).toBeInTheDocument();
  });

  it("renders demo pages in a Demos section", () => {
    renderSidebar();

    expect(screen.getByText("Sign In")).toBeInTheDocument();
  });

  it("marks the Demos section as a separate population from the component categories (#8988)", () => {
    renderSidebar();

    // The sidebar sums to more than "Browse by category" because it appends a
    // synthetic Demos section on top of the same NAV_SECTIONS the browse page
    // renders. Without this note, summing every visible section count reads
    // as a disagreement with the browse-by-category total.
    expect(
      screen.getByText(/full-page demos.*not (?:one of the )?component categories/i)
    ).toBeInTheDocument();
  });

  it("collapses section on click", () => {
    renderSidebar();

    expect(screen.getByText("Button")).toBeInTheDocument();
    const formsHeader = screen.getByText("Forms").closest("button")!;
    fireEvent.click(formsHeader);

    expect(screen.queryByText("Button")).not.toBeInTheDocument();
    expect(screen.queryByText("Input")).not.toBeInTheDocument();
    // Other sections still visible
    expect(screen.getByText("Card")).toBeInTheDocument();
  });

  it("expands a collapsed section on click", () => {
    renderSidebar();

    const formsHeader = screen.getByText("Forms").closest("button")!;
    fireEvent.click(formsHeader); // collapse
    expect(screen.queryByText("Button")).not.toBeInTheDocument();

    fireEvent.click(formsHeader); // expand
    expect(screen.getByText("Button")).toBeInTheDocument();
  });

  it("filters items by search input", () => {
    renderSidebar();

    const searchInput = screen.getByLabelText("Filter components");
    fireEvent.change(searchInput, { target: { value: "button" } });

    expect(screen.getByText("Button")).toBeInTheDocument();
    expect(screen.queryByText("Card")).not.toBeInTheDocument();
    expect(screen.queryByText("Table")).not.toBeInTheDocument();
    expect(screen.queryByText("Input")).not.toBeInTheDocument();
  });

  it("shows empty state when filter matches nothing", () => {
    renderSidebar();

    const searchInput = screen.getByLabelText("Filter components");
    fireEvent.change(searchInput, { target: { value: "zzzznonexistent" } });

    expect(screen.getByText(/No components match/)).toBeInTheDocument();
  });

  it("clears filter when clear button is clicked", () => {
    renderSidebar();

    const searchInput = screen.getByLabelText("Filter components");
    fireEvent.change(searchInput, { target: { value: "button" } });

    expect(screen.queryByText("Card")).not.toBeInTheDocument();

    const clearButton = screen.getByLabelText("Clear filter");
    fireEvent.click(clearButton);

    expect(screen.getByText("Card")).toBeInTheDocument();
    expect(screen.getByText("Button")).toBeInTheDocument();
  });

  it("shows section item counts", () => {
    renderSidebar();

    // Forms has 2 items, Data Display has 2 items
    const counts = screen.getAllByText("2");
    expect(counts.length).toBeGreaterThanOrEqual(2);
  });

  it("persists collapsed state to localStorage", () => {
    renderSidebar();

    const formsHeader = screen.getByText("Forms").closest("button")!;
    fireEvent.click(formsHeader);

    const stored = localStorage.getItem("rialto-showcase-collapsed");
    expect(stored).toBeTruthy();
    const parsed = JSON.parse(stored!);
    expect(parsed).toContain("Forms");
  });

  it("has correct aria-label for navigation", () => {
    renderSidebar();
    expect(screen.getByLabelText("Component navigation")).toBeInTheDocument();
  });

  it("renders backdrop when mobile open", () => {
    renderSidebar({ isMobileOpen: true });
    // The backdrop div is rendered (aria-hidden)
    const backdrop = document.querySelector('[aria-hidden="true"]');
    expect(backdrop).toBeInTheDocument();
  });

  it("offers a close control while the mobile drawer is open", () => {
    const onMobileClose = vi.fn();
    renderSidebar({ isMobileOpen: true, onMobileClose });
    fireEvent.click(screen.getByRole("button", { name: "Close sidebar" }));
    expect(onMobileClose).toHaveBeenCalledTimes(1);
  });

  it("does not render the mobile close control while the drawer is closed", () => {
    renderSidebar({ isMobileOpen: false });
    expect(screen.queryByRole("button", { name: "Close sidebar" })).not.toBeInTheDocument();
  });

  it("calls onMobileClose when backdrop is clicked", () => {
    const onMobileClose = vi.fn();
    renderSidebar({ isMobileOpen: true, onMobileClose });
    const backdrop = document.querySelector('[aria-hidden="true"]') as HTMLElement;
    fireEvent.click(backdrop);
    expect(onMobileClose).toHaveBeenCalled();
  });

  it("calls onMobileClose when Escape key is pressed while mobile open", () => {
    const onMobileClose = vi.fn();
    renderSidebar({ isMobileOpen: true, onMobileClose });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onMobileClose).toHaveBeenCalled();
  });

  it("does not call onMobileClose on Escape when mobile closed", () => {
    const onMobileClose = vi.fn();
    renderSidebar({ isMobileOpen: false, onMobileClose });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onMobileClose).not.toHaveBeenCalled();
  });

  it("calls onMobileClose when a nav link is clicked", () => {
    const onMobileClose = vi.fn();
    renderSidebar({ isMobileOpen: true, onMobileClose, activePath: "/components/card" });
    // Click a non-coming-soon nav link (Button)
    const buttonLink = screen.getByText("Button");
    fireEvent.click(buttonLink);
    expect(onMobileClose).toHaveBeenCalled();
  });

  it("does not crash when no onMobileClose provided and nav link clicked", () => {
    // onMobileClose is optional — this should not throw
    renderSidebar({ isMobileOpen: false });
    const buttonLink = screen.getByText("Button");
    expect(() => fireEvent.click(buttonLink)).not.toThrow();
  });

  it("prevents body scroll when mobile open", () => {
    renderSidebar({ isMobileOpen: true });
    expect(document.body.style.overflow).toBe("hidden");
  });

  it("restores body scroll when mobile closes", () => {
    const { rerender } = renderSidebar({ isMobileOpen: true });
    expect(document.body.style.overflow).toBe("hidden");
    rerender(
      <MemoryRouter>
        <ShowcaseSidebar
          sections={MOCK_SECTIONS}
          demoPages={MOCK_DEMO_PAGES}
          activePath="/components/button"
          onNavigate={vi.fn()}
          isMobileOpen={false}
        />
      </MemoryRouter>
    );
    expect(document.body.style.overflow).toBe("");
  });

  it("pulls Tab and Shift+Tab back into the open mobile drawer when focus is outside", () => {
    renderSidebar({ isMobileOpen: true });
    const nav = screen.getByLabelText("Component navigation");
    const focusable = nav.querySelectorAll<HTMLElement>(
      'input, button, [href], [tabindex]:not([tabindex="-1"])'
    );
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;

    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(nav.contains(document.activeElement)).toBe(false);

    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(first);

    first.blur();
    expect(nav.contains(document.activeElement)).toBe(false);

    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it("restores any prior body overflow value instead of clearing it", () => {
    try {
      document.body.style.overflow = "clip";
      const closed = renderSidebar({ isMobileOpen: false });
      closed.unmount();
      expect(document.body.style.overflow).toBe("clip");

      const opened = renderSidebar({ isMobileOpen: true });
      expect(document.body.style.overflow).toBe("hidden");
      opened.unmount();
      expect(document.body.style.overflow).toBe("clip");
    } finally {
      document.body.style.overflow = "";
    }
  });

  it("does not call onMobileClose when a nav link is clicked while the mobile drawer is closed", () => {
    const onMobileClose = vi.fn();
    renderSidebar({ isMobileOpen: false, onMobileClose });
    fireEvent.click(screen.getByText("Button"));
    expect(onMobileClose).not.toHaveBeenCalled();
  });

  it("restores focus to the triggering element when the mobile drawer closes", () => {
    const { rerender } = render(
      <MemoryRouter>
        <button type="button">Open menu</button>
        <ShowcaseSidebar
          sections={MOCK_SECTIONS}
          demoPages={MOCK_DEMO_PAGES}
          activePath="/components/button"
          onNavigate={vi.fn()}
          isMobileOpen={false}
        />
      </MemoryRouter>
    );

    const trigger = screen.getByRole("button", { name: "Open menu" });
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    rerender(
      <MemoryRouter>
        <button type="button">Open menu</button>
        <ShowcaseSidebar
          sections={MOCK_SECTIONS}
          demoPages={MOCK_DEMO_PAGES}
          activePath="/components/button"
          onNavigate={vi.fn()}
          isMobileOpen={true}
        />
      </MemoryRouter>
    );
    expect(screen.getByLabelText("Component navigation").contains(document.activeElement)).toBe(
      true
    );

    rerender(
      <MemoryRouter>
        <button type="button">Open menu</button>
        <ShowcaseSidebar
          sections={MOCK_SECTIONS}
          demoPages={MOCK_DEMO_PAGES}
          activePath="/components/button"
          onNavigate={vi.fn()}
          isMobileOpen={false}
        />
      </MemoryRouter>
    );
    expect(document.activeElement).toBe(trigger);
  });

  it("does not steal focus when another control outside the sidebar receives focus before closing", () => {
    const { rerender } = render(
      <MemoryRouter>
        <button type="button">Open sidebar</button>
        <button type="button">Open menu</button>
        <ShowcaseSidebar
          sections={MOCK_SECTIONS}
          demoPages={MOCK_DEMO_PAGES}
          activePath="/components/button"
          onNavigate={vi.fn()}
          isMobileOpen={false}
        />
      </MemoryRouter>
    );

    const openSidebar = screen.getByRole("button", { name: "Open sidebar" });
    const openMenu = screen.getByRole("button", { name: "Open menu" });
    openSidebar.focus();

    rerender(
      <MemoryRouter>
        <button type="button">Open sidebar</button>
        <button type="button">Open menu</button>
        <ShowcaseSidebar
          sections={MOCK_SECTIONS}
          demoPages={MOCK_DEMO_PAGES}
          activePath="/components/button"
          onNavigate={vi.fn()}
          isMobileOpen={true}
        />
      </MemoryRouter>
    );
    expect(screen.getByLabelText("Component navigation").contains(document.activeElement)).toBe(
      true
    );

    openMenu.focus();
    expect(document.activeElement).toBe(openMenu);

    rerender(
      <MemoryRouter>
        <button type="button">Open sidebar</button>
        <button type="button">Open menu</button>
        <ShowcaseSidebar
          sections={MOCK_SECTIONS}
          demoPages={MOCK_DEMO_PAGES}
          activePath="/components/button"
          onNavigate={vi.fn()}
          isMobileOpen={false}
        />
      </MemoryRouter>
    );
    expect(document.activeElement).toBe(openMenu);
  });

  it('announces empty filter results with role="status"', () => {
    renderSidebar();
    fireEvent.change(screen.getByLabelText("Filter components"), {
      target: { value: "zzzznonexistent" },
    });
    expect(screen.getByRole("heading", { name: "No components match" })).toBeInTheDocument();
    expect(screen.getByText(/Nothing in the list matches "zzzznonexistent"/)).toBeInTheDocument();
  });

  it("ignores non-string and corrupt localStorage entries when loading collapsed sections", () => {
    localStorage.setItem("rialto-showcase-collapsed", JSON.stringify(["Forms", 42, null, {}]));
    const { unmount } = renderSidebar();
    expect(screen.queryByText("Button")).not.toBeInTheDocument();
    expect(screen.getByText("Card")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Data Display").closest("button")!);
    const stored = JSON.parse(localStorage.getItem("rialto-showcase-collapsed") ?? "[]");
    expect(stored).toEqual(["Forms", "Data Display"]);
    unmount();

    localStorage.setItem("rialto-showcase-collapsed", "{not-json");
    renderSidebar();
    expect(screen.getByText("Button")).toBeInTheDocument();
    expect(screen.getByText("Card")).toBeInTheDocument();
  });

  it("handles localStorage write failures without throwing", () => {
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    try {
      renderSidebar();
      fireEvent.click(screen.getByText("Forms").closest("button")!);
      expect(screen.queryByText("Button")).not.toBeInTheDocument();
    } finally {
      setItemSpy.mockRestore();
    }
  });
});
