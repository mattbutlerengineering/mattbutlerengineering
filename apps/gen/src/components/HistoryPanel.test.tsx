import { FAILED_REFINE_MARKER } from "../lib/entry-kind.js";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { HistoryPanel } from "./HistoryPanel.js";
import type { StoredSpec } from "../types.js";

vi.mock("./HistoryPanel.module.css", () => ({
  default: {
    panel: "panel",
    filterBar: "filterBar",
    filterTab: "filterTab",
    filterTabActive: "filterTabActive",
    searchBar: "searchBar",
    searchInput: "searchInput",
    searchClear: "searchClear",
    entryCount: "entryCount",
    empty: "empty",
    list: "list",
    listItem: "listItem",
    listItemFocused: "listItemFocused",
    item: "item",
    itemActive: "itemActive",
    itemPrompt: "itemPrompt",
    itemMeta: "itemMeta",
    itemTime: "itemTime",
    metaDot: "metaDot",
    refinedTag: "refinedTag",
    failedTag: "failedTag",
    nodeRefineTag: "nodeRefineTag",
    metaStar: "metaStar",
    deleteConfirm: "deleteConfirm",
    deleteConfirmLabel: "deleteConfirmLabel",
    deleteConfirmYes: "deleteConfirmYes",
    deleteConfirmNo: "deleteConfirmNo",
    itemActions: "itemActions",
    itemActionsHasFavorite: "itemActionsHasFavorite",
    starButton: "starButton",
    starButtonActive: "starButtonActive",
    replayButton: "replayButton",
    deleteButton: "deleteButton",
    errorState: "errorState",
    retryButton: "retryButton",
  },
}));

const createMockEntry = (overrides: Partial<StoredSpec> = {}): StoredSpec => ({
  id: "spec-1",
  userId: "user-1",
  prompt: "Generate a test spec",
  spec: {},
  rawLines: [],
  isFavorite: false,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...overrides,
});

describe("HistoryPanel", () => {
  const defaultProps = {
    entries: [] as StoredSpec[],
    activeId: null as string | null,
    filter: "all" as const,
    isLoading: false,
    onSelect: vi.fn(),
    onReplay: vi.fn(),
    onToggleFavorite: vi.fn(),
    onDelete: vi.fn(),
    onFilterChange: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should show loading message when loading and empty", () => {
    render(<HistoryPanel {...defaultProps} isLoading={true} entries={[]} />);
    expect(screen.getByText("Loading...")).toBeDefined();
  });

  // Browser audit #7463: two unlabeled <aside>s tripped axe landmark-unique.
  it("names its complementary landmark so it is distinct from the JSON inspector", () => {
    render(<HistoryPanel {...defaultProps} />);
    expect(screen.getByRole("complementary", { name: "History" })).toBeDefined();
  });

  it("should show 'No history yet' when empty and not loading", () => {
    render(<HistoryPanel {...defaultProps} />);
    expect(screen.getByText("No history yet")).toBeDefined();
  });

  it("should show 'No favorites yet' when filter is favorites and empty", () => {
    render(<HistoryPanel {...defaultProps} filter="favorites" />);
    expect(screen.getByText("No favorites yet")).toBeDefined();
  });

  it("should show a deliberate error state instead of the empty state when history fails to load (#7463)", () => {
    render(<HistoryPanel {...defaultProps} error={new Error("Network error")} />);
    expect(screen.getByText("Couldn't load history")).toBeDefined();
    expect(screen.queryByText("No history yet")).toBeNull();
  });

  it("announces the history load failure to assistive tech", () => {
    render(<HistoryPanel {...defaultProps} error={new Error("Network error")} />);
    expect(screen.getByRole("alert").textContent).toContain("Couldn't load history");
  });

  it("calls onRetry when the error state's retry button is clicked", () => {
    const onRetry = vi.fn();
    render(<HistoryPanel {...defaultProps} error={new Error("Network error")} onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("prefers showing loaded entries over a stale error from a failed background refresh", () => {
    const entries = [createMockEntry()];
    render(<HistoryPanel {...defaultProps} entries={entries} error={new Error("Network error")} />);
    expect(screen.queryByText("Couldn't load history")).toBeNull();
  });

  it("should show search input", () => {
    const entries = [createMockEntry()];
    render(<HistoryPanel {...defaultProps} entries={entries} />);
    expect(screen.getByPlaceholderText("Search prompts...")).toBeDefined();
  });

  it("should give the search input an accessible name", () => {
    render(<HistoryPanel {...defaultProps} entries={[createMockEntry()]} />);
    expect(screen.getByRole("textbox", { name: "Search prompts" })).toBeDefined();
  });

  it("should show entry count", () => {
    const entries = [createMockEntry({ id: "1" }), createMockEntry({ id: "2" })];
    render(<HistoryPanel {...defaultProps} entries={entries} />);
    expect(screen.getByText("2 specs")).toBeDefined();
  });

  it("should show entry count with filter", () => {
    const entries = [
      createMockEntry({ id: "1", isFavorite: true }),
      createMockEntry({ id: "2", isFavorite: false }),
    ];
    render(<HistoryPanel {...defaultProps} entries={entries} filter="favorites" />);
    expect(screen.getByText("1 of 2 specs")).toBeDefined();
  });

  it("should render entries with prompt text", () => {
    const entries = [createMockEntry({ prompt: "My test prompt" })];
    render(<HistoryPanel {...defaultProps} entries={entries} />);
    expect(screen.getByText(/my test prompt/i)).toBeDefined();
  });

  it("should call onSelect when entry is clicked", () => {
    const onSelect = vi.fn();
    const entries = [createMockEntry({ id: "spec-1" })];
    render(<HistoryPanel {...defaultProps} entries={entries} onSelect={onSelect} />);
    fireEvent.click(screen.getByText(/generate a test spec/i));
    expect(onSelect).toHaveBeenCalledWith("spec-1");
  });

  it("should call onToggleFavorite when star is clicked", () => {
    const onToggleFavorite = vi.fn();
    const entries = [createMockEntry({ id: "spec-1", isFavorite: false })];
    render(
      <HistoryPanel {...defaultProps} entries={entries} onToggleFavorite={onToggleFavorite} />
    );
    fireEvent.click(screen.getByLabelText("Favorite"));
    expect(onToggleFavorite).toHaveBeenCalledWith("spec-1");
  });

  it("should call onReplay when replay button is clicked", () => {
    const onReplay = vi.fn();
    const entries = [createMockEntry({ id: "spec-1" })];
    render(<HistoryPanel {...defaultProps} entries={entries} onReplay={onReplay} />);
    fireEvent.click(screen.getByRole("button", { name: /replay/i }));
    expect(onReplay).toHaveBeenCalledWith("spec-1");
  });

  it("should show delete confirmation when delete is clicked", () => {
    const onDelete = vi.fn();
    const entries = [createMockEntry({ id: "spec-1" })];
    render(<HistoryPanel {...defaultProps} entries={entries} onDelete={onDelete} />);
    fireEvent.click(screen.getByRole("button", { name: /delete/i }));
    expect(screen.getByText("Delete?")).toBeDefined();
  });

  it("should call onDelete when delete is confirmed", async () => {
    const onDelete = vi.fn();
    const entries = [createMockEntry({ id: "spec-1" })];
    render(<HistoryPanel {...defaultProps} entries={entries} onDelete={onDelete} />);
    fireEvent.click(screen.getByRole("button", { name: /delete/i }));
    fireEvent.click(screen.getByRole("button", { name: /confirm delete/i }));
    expect(onDelete).toHaveBeenCalledWith("spec-1");
  });

  it("should cancel delete when cancel is clicked", () => {
    const onDelete = vi.fn();
    const entries = [createMockEntry({ id: "spec-1" })];
    render(<HistoryPanel {...defaultProps} entries={entries} onDelete={onDelete} />);
    fireEvent.click(screen.getByRole("button", { name: /delete/i }));
    fireEvent.click(screen.getByRole("button", { name: /cancel delete/i }));
    expect(onDelete).not.toHaveBeenCalled();
  });

  it("should filter entries by search term", () => {
    const entries = [
      createMockEntry({ id: "1", prompt: "First prompt" }),
      createMockEntry({ id: "2", prompt: "Second prompt" }),
    ];
    render(<HistoryPanel {...defaultProps} entries={entries} />);

    const searchInput = screen.getByPlaceholderText("Search prompts...");
    fireEvent.change(searchInput, { target: { value: "first" } });

    expect(screen.getByText(/first prompt/i)).toBeDefined();
    expect(screen.queryByText(/second prompt/i)).toBeNull();
  });

  it("should show 'No matching prompts' when search has no results", () => {
    const entries = [createMockEntry({ prompt: "First prompt" })];
    render(<HistoryPanel {...defaultProps} entries={entries} />);

    const searchInput = screen.getByPlaceholderText("Search prompts...");
    fireEvent.change(searchInput, { target: { value: "nonexistent" } });

    expect(screen.getByText("No matching prompts")).toBeDefined();
  });

  it("should call onFilterChange when filter tab is clicked", () => {
    const onFilterChange = vi.fn();
    render(<HistoryPanel {...defaultProps} onFilterChange={onFilterChange} />);

    fireEvent.click(screen.getByText("Favorites"));
    expect(onFilterChange).toHaveBeenCalledWith("favorites");
  });

  it("should display favorite star for favorited entries", () => {
    const entries = [createMockEntry({ id: "spec-1", isFavorite: true })];
    render(<HistoryPanel {...defaultProps} entries={entries} />);
    const starButton = screen.getByRole("button", { name: /unfavorite/i });
    expect(starButton).toBeDefined();
  });

  it("should show 'Refined' tag for refined prompts", () => {
    const entries = [createMockEntry({ prompt: "Refined: Generate a spec" })];
    render(<HistoryPanel {...defaultProps} entries={entries} />);
    expect(screen.getByText("Refined")).toBeDefined();
  });

  it("shows the Refined tag from the kind field", () => {
    const entries = [createMockEntry({ prompt: "make it blue", kind: "refine" })];
    render(<HistoryPanel {...defaultProps} entries={entries} />);
    expect(screen.getByText("Refined")).toBeDefined();
    expect(screen.getByText("make it blue")).toBeDefined();
  });

  it("shows the Failed tag from the kind field", () => {
    const entries = [createMockEntry({ prompt: "draw", kind: "failed" })];
    render(<HistoryPanel {...defaultProps} entries={entries} />);
    expect(screen.getByText("Failed")).toBeDefined();
  });

  it("disables Replay on a failed refinement but not on a failed generation", () => {
    const entries = [
      createMockEntry({
        id: "a",
        prompt: "make it blue",
        kind: "failed",
        rawLines: [FAILED_REFINE_MARKER],
      }),
      createMockEntry({ id: "b", prompt: "draw", kind: "failed", rawLines: [] }),
    ];
    render(<HistoryPanel {...defaultProps} entries={entries} />);
    const buttons = screen.getAllByLabelText("Replay prompt") as HTMLButtonElement[];
    expect(buttons[0]?.disabled).toBe(true);
    expect(buttons[1]?.disabled).toBe(false);
  });

  it("strips the legacy prefix from the displayed prompt", () => {
    const entries = [createMockEntry({ prompt: "Refined: make it blue" })];
    render(<HistoryPanel {...defaultProps} entries={entries} />);
    expect(screen.getByText("make it blue")).toBeDefined();
  });

  it("disables replay for refine entries", () => {
    const entries = [createMockEntry({ prompt: "make it blue", kind: "refine" })];
    render(<HistoryPanel {...defaultProps} entries={entries} />);
    expect((screen.getByRole("button", { name: /replay/i }) as HTMLButtonElement).disabled).toBe(
      true
    );
  });

  it("enables replay and shows a node-refine badge for diff-backed refine entries", () => {
    const sub = (type: string) => ({ root: "card", elements: { card: { type, props: {} } } });
    const entries = [
      createMockEntry({
        prompt: "make it a grid",
        kind: "refine",
        refinement: { parentId: null, path: "card", before: sub("Stack"), after: sub("Grid") },
      }),
    ];
    render(<HistoryPanel {...defaultProps} entries={entries} />);
    expect((screen.getByRole("button", { name: /replay/i }) as HTMLButtonElement).disabled).toBe(
      false
    );
    expect(screen.getByText("node refine \u00B7 Grid")).toBeDefined();
  });

  it("keeps replay disabled for refine entries whose refinement is null", () => {
    const entries = [createMockEntry({ prompt: "x", kind: "refine", refinement: null })];
    render(<HistoryPanel {...defaultProps} entries={entries} />);
    expect((screen.getByRole("button", { name: /replay/i }) as HTMLButtonElement).disabled).toBe(
      true
    );
    expect(screen.queryByText(/node refine/)).toBeNull();
  });

  it("should show 'Failed' tag for recorded failed attempts", () => {
    const entries = [createMockEntry({ prompt: "Failed: Generate a spec" })];
    render(<HistoryPanel {...defaultProps} entries={entries} />);
    expect(screen.getByText("Failed")).toBeDefined();
  });

  it("supports ArrowDown, ArrowUp, Home, End, and Enter navigation on the listbox", () => {
    const onSelect = vi.fn();
    const entries = [
      createMockEntry({ id: "spec-1", prompt: "First" }),
      createMockEntry({ id: "spec-2", prompt: "Second" }),
      createMockEntry({ id: "spec-3", prompt: "Third" }),
    ];
    render(<HistoryPanel {...defaultProps} entries={entries} onSelect={onSelect} />);

    const listbox = screen.getByRole("listbox", { name: "Prompt history" });

    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    expect(listbox.getAttribute("aria-activedescendant")).toBe("history-item-spec-1");

    fireEvent.keyDown(listbox, { key: "End" });
    expect(listbox.getAttribute("aria-activedescendant")).toBe("history-item-spec-3");

    fireEvent.keyDown(listbox, { key: "ArrowUp" });
    expect(listbox.getAttribute("aria-activedescendant")).toBe("history-item-spec-2");

    fireEvent.keyDown(listbox, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("spec-2");

    fireEvent.keyDown(listbox, { key: "Home" });
    expect(listbox.getAttribute("aria-activedescendant")).toBe("history-item-spec-1");
  });

  it("clamps aria-activedescendant and Enter selection when filteredEntries shrinks", () => {
    const onSelect = vi.fn();
    const entries = [
      createMockEntry({ id: "spec-1", prompt: "First" }),
      createMockEntry({ id: "spec-2", prompt: "Second" }),
      createMockEntry({ id: "spec-3", prompt: "Third" }),
    ];
    const { rerender } = render(
      <HistoryPanel {...defaultProps} entries={entries} onSelect={onSelect} />
    );

    const listbox = screen.getByRole("listbox", { name: "Prompt history" });
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    expect(listbox.getAttribute("aria-activedescendant")).toBe("history-item-spec-3");

    rerender(<HistoryPanel {...defaultProps} entries={entries.slice(0, 2)} onSelect={onSelect} />);

    expect(listbox.getAttribute("aria-activedescendant")).toBe("history-item-spec-2");
    fireEvent.keyDown(listbox, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("spec-2");
  });

  it("does not intercept Enter on descendant delete confirmation buttons", () => {
    const onSelect = vi.fn();
    const entries = [
      createMockEntry({ id: "spec-1", prompt: "First" }),
      createMockEntry({ id: "spec-2", prompt: "Second" }),
    ];
    render(<HistoryPanel {...defaultProps} entries={entries} onSelect={onSelect} />);

    const listbox = screen.getByRole("listbox", { name: "Prompt history" });
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    expect(listbox.getAttribute("aria-activedescendant")).toBe("history-item-spec-1");

    fireEvent.click(screen.getAllByRole("button", { name: "Delete spec" })[1]!);

    const confirmBtn = screen.getByRole("button", { name: "Confirm delete" });
    const confirmNotCanceled = fireEvent.keyDown(confirmBtn, { key: "Enter" });
    expect(confirmNotCanceled).toBe(true);
    expect(onSelect).not.toHaveBeenCalled();

    const cancelBtn = screen.getByRole("button", { name: "Cancel delete" });
    const cancelNotCanceled = fireEvent.keyDown(cancelBtn, { key: "Enter" });
    expect(cancelNotCanceled).toBe(true);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("exposes active filter state via aria-pressed on filter tabs", () => {
    const { rerender } = render(<HistoryPanel {...defaultProps} filter="all" />);
    expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Favorites" }).getAttribute("aria-pressed")).toBe(
      "false"
    );

    rerender(<HistoryPanel {...defaultProps} filter="favorites" />);
    expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("button", { name: "Favorites" }).getAttribute("aria-pressed")).toBe(
      "true"
    );
  });
});
