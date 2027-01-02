import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TemplateGallery, TEMPLATES } from "./TemplateGallery.js";

vi.mock("@mattbutlerengineering/rialto", () => ({
  Badge: ({
    children,
    variant,
    size,
  }: {
    children?: React.ReactNode;
    variant?: string;
    size?: string;
  }) => (
    <span data-testid="badge" data-variant={variant} data-size={size}>
      {children}
    </span>
  ),
  Shortcut: ({ keys }: { keys: string[] }) => <span data-testid="shortcut">{keys.join("+")}</span>,
  Button: ({
    children,
    onClick,
    ...props
  }: {
    children?: React.ReactNode;
    onClick?: () => void;
  }) => (
    <button type="button" onClick={onClick} {...props}>
      {children}
    </button>
  ),
  EmptyState: ({
    heading,
    description,
    action,
  }: {
    heading?: string;
    description?: string;
    action?: React.ReactNode;
  }) => (
    <div>
      {heading ? <h2>{heading}</h2> : null}
      {description ? <p>{description}</p> : null}
      {action}
    </div>
  ),
}));

vi.mock("./TemplateGallery.module.css", () => ({
  default: {
    overlay: "overlay",
    panel: "panel",
    header: "header",
    headerLeft: "headerLeft",
    title: "title",
    shortcutHint: "shortcutHint",
    closeButton: "closeButton",
    body: "body",
    sidebar: "sidebar",
    categoryButton: "categoryButton",
    categoryButtonActive: "categoryButtonActive",
    categoryCount: "categoryCount",
    main: "main",
    searchBar: "searchBar",
    searchInput: "searchInput",
    templateGrid: "templateGrid",
    card: "card",
    cardEnter: "cardEnter",
    cardTitle: "cardTitle",
    cardDescription: "cardDescription",
    cardFooter: "cardFooter",
    empty: "empty",
    emptyIcon: "emptyIcon",
    emptyText: "emptyText",
  },
}));

describe("TemplateGallery", () => {
  const defaultProps = {
    open: true,
    onClose: vi.fn(),
    onSelect: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders nothing when open is false", () => {
    render(<TemplateGallery {...defaultProps} open={false} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("renders the dialog when open is true", () => {
    render(<TemplateGallery {...defaultProps} />);
    expect(screen.getByRole("dialog")).toBeDefined();
  });

  it("renders the Templates heading", () => {
    render(<TemplateGallery {...defaultProps} />);
    expect(screen.getByRole("heading", { name: /templates/i })).toBeDefined();
  });

  it("shows the real templates shortcut, not Ctrl+T", () => {
    render(<TemplateGallery {...defaultProps} />);
    expect(screen.getByTestId("shortcut").textContent).toBe("Alt+Shift+T");
  });

  it("renders all category buttons including All", () => {
    render(<TemplateGallery {...defaultProps} />);
    expect(screen.getByRole("button", { name: /^All/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /^Dashboards/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /^Forms/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /^Data Display/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /^Marketing/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /^Feedback/ })).toBeDefined();
  });

  it("renders per-category sidebar counts matching the template catalog", () => {
    render(<TemplateGallery {...defaultProps} />);
    expect(screen.getByRole("button", { name: /^Dashboards/ }).textContent).toContain("4");
    expect(screen.getByRole("button", { name: /^Forms/ }).textContent).toContain("12");
    expect(screen.getByRole("button", { name: /^Data Display/ }).textContent).toContain("18");
    expect(screen.getByRole("button", { name: /^Marketing/ }).textContent).toContain("6");
    expect(screen.getByRole("button", { name: /^Feedback/ }).textContent).toContain("7");
  });

  it("renders template cards with titles", () => {
    render(<TemplateGallery {...defaultProps} />);
    expect(screen.getByText("Analytics Dashboard")).toBeDefined();
    expect(screen.getByText("Registration Form")).toBeDefined();
    expect(screen.getByText("Landing Page")).toBeDefined();
  });

  it("renders the Delete Confirmation Flow template", () => {
    render(<TemplateGallery {...defaultProps} />);
    expect(screen.getByText("Delete Confirmation Flow")).toBeDefined();
  });

  it("renders template card descriptions", () => {
    render(<TemplateGallery {...defaultProps} />);
    expect(screen.getByText(/KPI cards, a large headline stat/i)).toBeDefined();
  });

  it("filters templates when a category is clicked", () => {
    render(<TemplateGallery {...defaultProps} />);
    fireEvent.click(screen.getByRole("button", { name: /^Forms/ }));
    expect(screen.getByText("Registration Form")).toBeDefined();
    expect(screen.getByText("Checkout Form")).toBeDefined();
    expect(screen.queryByText("Analytics Dashboard")).toBeNull();
    expect(screen.queryByText("Landing Page")).toBeNull();
  });

  it("shows all templates when All category is clicked after filtering", () => {
    render(<TemplateGallery {...defaultProps} />);
    fireEvent.click(screen.getByRole("button", { name: /^Dashboards/ }));
    fireEvent.click(screen.getByRole("button", { name: /^All/ }));
    expect(screen.getByText("Analytics Dashboard")).toBeDefined();
    expect(screen.getByText("Registration Form")).toBeDefined();
  });

  it("calls onSelect and onClose when a template card is clicked", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(<TemplateGallery {...defaultProps} onSelect={onSelect} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: /^Analytics Dashboard /i }));
    expect(onSelect).toHaveBeenCalledWith(
      "Dashboard with KPI cards in Cards, a Stat for the headline figure, a BarChart of monthly revenue for the last 6 months, Badges showing week-over-week change, and a recent activity DataTable"
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("filters templates by search input title match", () => {
    render(<TemplateGallery {...defaultProps} />);
    const searchInput = screen.getByRole("textbox", { name: /search templates/i });
    fireEvent.change(searchInput, { target: { value: "kanban" } });
    expect(screen.getByText("Kanban Board")).toBeDefined();
    expect(screen.queryByText("Analytics Dashboard")).toBeNull();
  });

  it("filters templates by search input description match", () => {
    render(<TemplateGallery {...defaultProps} />);
    const searchInput = screen.getByRole("textbox", { name: /search templates/i });
    fireEvent.change(searchInput, { target: { value: "draggable columns" } });
    expect(screen.getByText("Kanban Board")).toBeDefined();
    expect(screen.queryByText("Analytics Dashboard")).toBeNull();
  });

  it("shows empty state when search has no matches", () => {
    render(<TemplateGallery {...defaultProps} />);
    const searchInput = screen.getByRole("textbox", { name: /search templates/i });
    fireEvent.change(searchInput, { target: { value: "zzznomatch" } });
    expect(screen.getByText("No templates match your search")).toBeDefined();
  });

  it("calls onClose when the close button is clicked", () => {
    const onClose = vi.fn();
    render(<TemplateGallery {...defaultProps} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: /close template gallery/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose when Escape key is pressed", () => {
    const onClose = vi.fn();
    render(<TemplateGallery {...defaultProps} onClose={onClose} />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not call onClose on Escape when gallery is closed", () => {
    const onClose = vi.fn();
    render(<TemplateGallery {...defaultProps} open={false} onClose={onClose} />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("calls onClose when overlay backdrop is clicked", () => {
    const onClose = vi.fn();
    render(<TemplateGallery {...defaultProps} onClose={onClose} />);
    // The overlay is the outermost div; clicking it (as target === currentTarget) triggers close
    const overlay = screen.getByRole("dialog").parentElement!;
    fireEvent.click(overlay, { target: overlay });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders the All button with total template count", () => {
    render(<TemplateGallery {...defaultProps} />);
    const allButton = screen.getByRole("button", { name: /^All/ });
    // Derive from the rendered grid rather than a literal: the invariant is that
    // the sidebar count matches the cards on screen, and a hardcoded number goes
    // stale the moment a template is added.
    const cards = document.querySelectorAll(".card");
    expect(allButton.textContent).toBe(`All${cards.length}`);
  });

  it("names each template card by its visible content (WCAG 2.5.3 Label in Name)", () => {
    render(<TemplateGallery {...defaultProps} />);
    const template = TEMPLATES[0];
    if (!template) throw new Error("expected at least one template");
    const expected = `${template.title} ${template.description} ${template.category}`;
    // A string `name` is an exact match against the computed accessible name.
    const card = screen.getByRole("button", { name: expected });
    // Words must not glue: axe joins text nodes with no separator.
    expect(card.textContent?.replace(/\s+/g, " ").trim()).toBe(expected);
    expect(card.getAttribute("aria-label")).toBeNull();
  });

  it("includes a Secure Verification template that elicits PinInput usage", () => {
    const onSelect = vi.fn();
    render(<TemplateGallery {...defaultProps} onSelect={onSelect} />);
    const searchInput = screen.getByRole("textbox", { name: /search templates/i });
    fireEvent.change(searchInput, { target: { value: "verification" } });

    const card = screen.getByRole("button", { name: /^Secure Verification /i });
    expect(card).toBeDefined();
    expect(card.textContent).toContain("Forms");

    fireEvent.click(card);
    expect(onSelect).toHaveBeenCalledWith(expect.stringMatching(/6-digit PinInput/));
  });

  it("includes an App Shell template that elicits Accordion and AppBar usage", () => {
    const onSelect = vi.fn();
    render(<TemplateGallery {...defaultProps} onSelect={onSelect} />);
    const searchInput = screen.getByRole("textbox", { name: /search templates/i });
    fireEvent.change(searchInput, { target: { value: "app shell" } });

    const card = screen.getByRole("button", { name: /^App Shell /i });
    expect(card).toBeDefined();
    expect(card.textContent).toContain("Marketing");

    fireEvent.click(card);
    expect(onSelect).toHaveBeenCalledWith(expect.stringMatching(/AppBar/));
    expect(onSelect).toHaveBeenCalledWith(expect.stringMatching(/Accordion/));
  });

  it("includes a Record Detail Panel template that elicits DataList usage", () => {
    const onSelect = vi.fn();
    render(<TemplateGallery {...defaultProps} onSelect={onSelect} />);
    const searchInput = screen.getByRole("textbox", { name: /search templates/i });
    fireEvent.change(searchInput, { target: { value: "record detail" } });

    const card = screen.getByRole("button", { name: /^Record Detail Panel /i });
    expect(card).toBeDefined();
    expect(card.textContent).toContain("Data Display");

    fireEvent.click(card);
    expect(onSelect).toHaveBeenCalledWith(expect.stringMatching(/DataList/));
  });

  it("includes an Integration Handshake template that elicits per-station status usage", () => {
    const onSelect = vi.fn();
    render(<TemplateGallery {...defaultProps} onSelect={onSelect} />);
    const searchInput = screen.getByRole("textbox", { name: /search templates/i });
    fireEvent.change(searchInput, { target: { value: "integration" } });

    const card = screen.getByRole("button", {
      name: /^Integration Handshake /i,
    });
    expect(card).toBeDefined();
    expect(card.textContent).toContain("Feedback");

    fireEvent.click(card);
    expect(onSelect).toHaveBeenCalledWith(expect.stringMatching(/Handshake/));
  });

  it("includes a Modal Form Dialog template that elicits non-confirmation Dialog usage", () => {
    const onSelect = vi.fn();
    render(<TemplateGallery {...defaultProps} onSelect={onSelect} />);
    const searchInput = screen.getByRole("textbox", { name: /search templates/i });
    fireEvent.change(searchInput, { target: { value: "modal form" } });

    const card = screen.getByRole("button", { name: /^Modal Form Dialog /i });
    expect(card).toBeDefined();
    expect(card.textContent).toContain("Forms");

    fireEvent.click(card);
    expect(onSelect).toHaveBeenCalledWith(expect.stringMatching(/Dialog/));
    // The audit credits every existing "confirmation dialog" mention to
    // ConfirmDialog, which is why Dialog still reads uncovered. This prompt only
    // counts if it steers somewhere a confirmation prompt would not.
    expect(onSelect).not.toHaveBeenCalledWith(expect.stringMatching(/confirmation dialog/i));
  });

  it("includes a Row Actions Menu template that elicits DropdownMenu usage", () => {
    const onSelect = vi.fn();
    render(<TemplateGallery {...defaultProps} onSelect={onSelect} />);
    const searchInput = screen.getByRole("textbox", { name: /search templates/i });
    fireEvent.change(searchInput, { target: { value: "row actions" } });

    const card = screen.getByRole("button", { name: /^Row Actions Menu /i });
    expect(card).toBeDefined();
    expect(card.textContent).toContain("Data Display");

    fireEvent.click(card);
    expect(onSelect).toHaveBeenCalledWith(expect.stringMatching(/DropdownMenu/));
  });

  it("includes a Live Departures Board template that elicits DepartureBoard usage", () => {
    const onSelect = vi.fn();
    render(<TemplateGallery {...defaultProps} onSelect={onSelect} />);
    const searchInput = screen.getByRole("textbox", { name: /search templates/i });
    fireEvent.change(searchInput, { target: { value: "departures board" } });

    const card = screen.getByRole("button", { name: /^Live Departures Board /i });
    expect(card).toBeDefined();
    expect(card.textContent).toContain("Data Display");

    fireEvent.click(card);
    expect(onSelect).toHaveBeenCalledWith(expect.stringMatching(/DepartureBoard/));
  });

  it("includes an Activity Log Panel template that elicits ScrollArea usage", () => {
    const onSelect = vi.fn();
    render(<TemplateGallery {...defaultProps} onSelect={onSelect} />);
    const searchInput = screen.getByRole("textbox", { name: /search templates/i });
    fireEvent.change(searchInput, { target: { value: "activity log panel" } });

    const card = screen.getByRole("button", { name: /^Activity Log Panel /i });
    expect(card).toBeDefined();
    expect(card.textContent).toContain("Data Display");

    fireEvent.click(card);
    expect(onSelect).toHaveBeenCalledWith(expect.stringMatching(/ScrollArea/));
  });

  it("includes a Regulars Club Card template that elicits LoyaltyCard usage", () => {
    const onSelect = vi.fn();
    render(<TemplateGallery {...defaultProps} onSelect={onSelect} />);
    const searchInput = screen.getByRole("textbox", { name: /search templates/i });
    fireEvent.change(searchInput, { target: { value: "regulars club" } });

    const card = screen.getByRole("button", { name: /^Regulars Club Card /i });
    expect(card).toBeDefined();
    expect(card.textContent).toContain("Data Display");

    fireEvent.click(card);
    expect(onSelect).toHaveBeenCalledWith(expect.stringMatching(/LoyaltyCard/));
  });

  it("includes a Deposit Card Preview template that elicits PaymentCard usage", () => {
    const onSelect = vi.fn();
    render(<TemplateGallery {...defaultProps} onSelect={onSelect} />);
    const searchInput = screen.getByRole("textbox", { name: /search templates/i });
    fireEvent.change(searchInput, { target: { value: "deposit card" } });

    const card = screen.getByRole("button", { name: /^Deposit Card Preview /i });
    expect(card).toBeDefined();
    expect(card.textContent).toContain("Data Display");

    fireEvent.click(card);
    expect(onSelect).toHaveBeenCalledWith(expect.stringMatching(/PaymentCard/));
    expect(onSelect).toHaveBeenCalledWith(expect.stringMatching(/display-only/i));
  });

  it("resets to All category and clears search when reopened", () => {
    const { rerender } = render(<TemplateGallery {...defaultProps} open={true} />);
    const searchInput = screen.getByRole("textbox", { name: /search templates/i });
    fireEvent.change(searchInput, { target: { value: "kanban" } });
    fireEvent.click(screen.getByRole("button", { name: /^Dashboards/ }));

    // Close and reopen
    rerender(<TemplateGallery {...defaultProps} open={false} />);
    rerender(<TemplateGallery {...defaultProps} open={true} />);

    const newSearchInput = screen.getByRole("textbox", { name: /search templates/i });
    expect((newSearchInput as HTMLInputElement).value).toBe("");
    // Every template should show again
    expect(screen.getByText("Analytics Dashboard")).toBeDefined();
    expect(screen.getByText("Registration Form")).toBeDefined();
  });

  it("restores focus to the previously focused trigger element when closed", () => {
    const { rerender } = render(
      <>
        <button type="button">Open Templates</button>
        <TemplateGallery {...defaultProps} open={false} />
      </>
    );
    const trigger = screen.getByRole("button", { name: "Open Templates" });
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    rerender(
      <>
        <button type="button">Open Templates</button>
        <TemplateGallery {...defaultProps} open={true} />
      </>
    );
    const searchInput = screen.getByRole("textbox", { name: /search templates/i });
    searchInput.focus();
    expect(document.activeElement).toBe(searchInput);

    rerender(
      <>
        <button type="button">Open Templates</button>
        <TemplateGallery {...defaultProps} open={false} />
      </>
    );
    expect(document.activeElement).toBe(trigger);
  });

  it("pulls Tab and Shift+Tab back into the dialog when focus is outside the panel", () => {
    render(<TemplateGallery {...defaultProps} open={true} />);
    const panel = screen.getByRole("dialog");
    const focusable = panel.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    );
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;

    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(panel.contains(document.activeElement)).toBe(false);

    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(first);

    first.blur();
    expect(panel.contains(document.activeElement)).toBe(false);

    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });
});
