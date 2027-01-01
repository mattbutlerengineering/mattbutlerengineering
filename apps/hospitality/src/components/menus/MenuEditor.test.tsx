import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { MenuWithSections } from "@mbe/api-client";

const api = vi.hoisted(() => ({
  getById: vi.fn(),
  update: vi.fn(),
  createSection: vi.fn(),
  updateSection: vi.fn(),
  deleteSection: vi.fn(),
  reorderSections: vi.fn(),
  createItem: vi.fn(),
  updateItem: vi.fn(),
  deleteItem: vi.fn(),
  reorderItems: vi.fn(),
}));

const toDataURL = vi.hoisted(() => vi.fn(async () => "data:image/png;base64,"));

vi.mock("qrcode", () => ({ default: { toDataURL, toString: vi.fn() } }));

vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: vi.fn(() => ({ menus: api })),
}));

import { MenuEditor } from "./MenuEditor.js";

const item = (id: string, name: string, priceCents: number, status = "AVAILABLE") => ({
  id,
  venueId: "v1",
  sectionId: "s1",
  name,
  description: null,
  priceCents,
  status,
  displayOrder: 0,
});

const menu = {
  id: "m1",
  venueId: "v1",
  name: "Dinner",
  slug: "dinner",
  description: null,
  status: "ACTIVE",
  displayOrder: 0,
  createdAt: "2026-10-18T00:00:00Z",
  updatedAt: "2026-10-18T00:00:00Z",
  sections: [
    {
      id: "s1",
      venueId: "v1",
      menuId: "m1",
      name: "Starters",
      displayOrder: 0,
      items: [item("i1", "Soup", 850), item("i2", "Bread", 400)],
    },
    { id: "s2", venueId: "v1", menuId: "m1", name: "Mains", displayOrder: 1, items: [] },
  ],
} as MenuWithSections;

function renderEditor(
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
) {
  return render(
    <QueryClientProvider client={queryClient}>
      <MenuEditor
        venueId="v1"
        menuId="m1"
        venueSlug="oak-table"
        currencyCode="USD"
        formatMoney={(cents) => `$${(cents / 100).toFixed(2)}`}
      />
    </QueryClientProvider>
  );
}

describe("MenuEditor", () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset());
    api.getById.mockResolvedValue(menu);
    for (const name of [
      "update",
      "createSection",
      "updateSection",
      "deleteSection",
      "reorderSections",
      "createItem",
      "updateItem",
      "deleteItem",
      "reorderItems",
    ] as const) {
      api[name].mockResolvedValue(undefined);
    }
  });

  it("renders each section with its dishes and venue-formatted prices", async () => {
    renderEditor();

    expect(await screen.findByRole("heading", { name: "Starters" })).toBeInTheDocument();
    expect(screen.getByText("Soup")).toBeInTheDocument();
    expect(screen.getByText("$8.50")).toBeInTheDocument();
    expect(screen.getByText("No dishes in this section yet.")).toBeInTheDocument();
  });

  it("offers a QR download for the menu's public page", async () => {
    renderEditor();

    expect(await screen.findByRole("button", { name: "Download QR" })).toBeInTheDocument();
  });

  it("encodes the guest page under the app's basename in the QR code", async () => {
    renderEditor();

    await userEvent.click(await screen.findByRole("button", { name: "Download QR" }));

    await waitFor(() =>
      expect(toDataURL).toHaveBeenCalledWith(
        `${window.location.origin}/hospitality/menu/oak-table/dinner`,
        expect.anything()
      )
    );
  });

  it("marks a dish sold out immediately and sends SOLD_OUT", async () => {
    let settle!: () => void;
    api.updateItem.mockReturnValue(new Promise<void>((resolve) => (settle = resolve)));
    renderEditor();

    const toggle = await screen.findByRole("switch", { name: "Soup sold out" });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);

    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Soup sold out" })).toBeChecked()
    );
    expect(api.updateItem).toHaveBeenCalledWith("v1", "m1", "s1", "i1", { status: "SOLD_OUT" });
    expect(screen.getByRole("status")).toHaveTextContent("Soup marked sold out.");
    settle();
  });

  it("rolls the toggle back and shows an alert when the request fails", async () => {
    api.updateItem.mockRejectedValue(new Error("boom"));
    renderEditor();

    fireEvent.click(await screen.findByRole("switch", { name: "Soup sold out" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Change not saved.");
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Soup sold out" })).not.toBeChecked()
    );
  });

  it("no longer says the dish is sold out once the request failed", async () => {
    api.updateItem.mockRejectedValue(new Error("boom"));
    renderEditor();

    fireEvent.click(await screen.findByRole("switch", { name: "Soup sold out" }));

    await screen.findByRole("alert");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("says a dish is hidden, and publishes it only when asked to show it", async () => {
    const [starters, mains] = menu.sections;
    const items = [item("i1", "Soup", 850, "HIDDEN")];
    api.getById.mockResolvedValue({ ...menu, sections: [{ ...starters, items }, mains] });
    api.updateItem.mockReturnValue(new Promise(() => {}));
    renderEditor();

    expect(await screen.findByText("Hidden from guests")).toBeVisible();
    expect(screen.queryByRole("switch", { name: "Soup sold out" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show to guests: Soup" }));

    await waitFor(() =>
      expect(api.updateItem).toHaveBeenCalledWith("v1", "m1", "s1", "i1", { status: "AVAILABLE" })
    );
    // The button is gone by now, so focus moves to the switch in its place.
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Soup sold out" })).toHaveFocus()
    );
  });

  it("shows the switch's visible label as 'Sold out', not a sentence naming the dish", async () => {
    renderEditor();

    await screen.findByRole("switch", { name: "Soup sold out" });
    expect(screen.queryByText("Soup sold out")).toBeNull();
    expect(screen.queryByText("Bread sold out")).toBeNull();
    expect(screen.getAllByText("Sold out").length).toBe(2);
  });

  it("reorders dishes with the move buttons (keyboard path)", async () => {
    renderEditor();

    fireEvent.click(await screen.findByRole("button", { name: "Move Soup down" }));

    await waitFor(() =>
      expect(api.reorderItems).toHaveBeenCalledWith("v1", "m1", "s1", ["i2", "i1"])
    );
    expect(screen.getByRole("status")).toHaveTextContent("Soup moved to position 2 of 2.");
  });

  it("disables moving the first dish up and the last dish down", async () => {
    renderEditor();

    expect(await screen.findByRole("button", { name: "Move Soup up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Bread down" })).toBeDisabled();
  });

  it("reorders dishes by dragging the grip onto another row", async () => {
    renderEditor();

    const grip = await screen.findByRole("img", { name: "Drag Bread to reorder" });
    const soupRow = screen.getByText("Soup").closest("li") as HTMLElement;
    fireEvent.dragStart(grip);
    fireEvent.drop(soupRow);

    await waitFor(() =>
      expect(api.reorderItems).toHaveBeenCalledWith("v1", "m1", "s1", ["i2", "i1"])
    );
  });

  it("does not move a section after its drag was cancelled", async () => {
    renderEditor();

    fireEvent.dragStart(await screen.findByRole("img", { name: "Drag Mains to reorder" }));
    // Escape, or a release outside every section: the drag ends without a drop.
    fireEvent.dragEnd(screen.getByRole("img", { name: "Drag Mains to reorder" }));

    fireEvent.dragStart(screen.getByRole("img", { name: "Drag Bread to reorder" }));
    fireEvent.drop(screen.getByText("Soup").closest("li") as HTMLElement);

    await waitFor(() => expect(api.reorderItems).toHaveBeenCalled());
    expect(api.reorderSections).not.toHaveBeenCalled();
  });

  it("reorders sections with the move buttons", async () => {
    renderEditor();

    fireEvent.click(await screen.findByRole("button", { name: "Move Starters down" }));

    await waitFor(() => expect(api.reorderSections).toHaveBeenCalledWith("v1", "m1", ["s2", "s1"]));
  });

  it("keeps a dish being typed when a refresh fails (#14654)", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderEditor(queryClient);
    const form = await screen.findByRole("form", { name: "Add a dish to Mains" });
    await user.type(within(form).getByLabelText("Dish name"), "Steak");

    api.getById.mockRejectedValue(new Error("offline"));
    await act(() => queryClient.invalidateQueries());

    expect(await screen.findByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.getByDisplayValue("Steak")).toBeInTheDocument();
  });

  it("adds a dish with the price converted to integer cents", async () => {
    const user = userEvent.setup();
    renderEditor();

    const form = await screen.findByRole("form", { name: "Add a dish to Mains" });
    await user.type(within(form).getByLabelText("Dish name"), "Steak");
    await user.type(within(form).getByLabelText("Price (USD)"), "12.50");
    await user.click(within(form).getByRole("button", { name: "Add dish" }));

    await waitFor(() =>
      expect(api.createItem).toHaveBeenCalledWith("v1", "m1", "s2", {
        name: "Steak",
        description: null,
        priceCents: 1250,
      })
    );
  });

  it("accepts a comma as the decimal mark in a dish price", async () => {
    const user = userEvent.setup();
    renderEditor();
    const form = await screen.findByRole("form", { name: "Add a dish to Mains" });
    await user.type(within(form).getByLabelText("Dish name"), "Steak");
    await user.type(within(form).getByLabelText("Price (USD)"), "12,50");
    await user.click(within(form).getByRole("button", { name: "Add dish" }));

    await waitFor(() =>
      expect(api.createItem).toHaveBeenCalledWith("v1", "m1", "s2", {
        name: "Steak",
        description: null,
        priceCents: 1250,
      })
    );
  });

  it("rejects a price with more than two decimals and keeps Add disabled", async () => {
    const user = userEvent.setup();
    renderEditor();

    const form = await screen.findByRole("form", { name: "Add a dish to Mains" });
    await user.type(within(form).getByLabelText("Dish name"), "Steak");
    await user.type(within(form).getByLabelText("Price (USD)"), "12.505");

    expect(within(form).getByText(/at most two decimals/)).toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Add dish" })).toBeDisabled();
  });

  it("rejects a negative price", async () => {
    const user = userEvent.setup();
    renderEditor();

    const form = await screen.findByRole("form", { name: "Add a dish to Mains" });
    await user.type(within(form).getByLabelText("Dish name"), "Steak");
    await user.type(within(form).getByLabelText("Price (USD)"), "-3");

    expect(within(form).getByRole("button", { name: "Add dish" })).toBeDisabled();
  });

  it("deletes a section only after confirmation", async () => {
    renderEditor();

    fireEvent.click(await screen.findByRole("button", { name: "Delete section Mains" }));
    expect(api.deleteSection).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));

    await waitFor(() => expect(api.deleteSection).toHaveBeenCalledWith("v1", "m1", "s2"));
  });

  it("saves menu details with a validated slug", async () => {
    const user = userEvent.setup();
    renderEditor();

    const slug = await screen.findByLabelText("URL slug");
    await user.clear(slug);
    await user.type(slug, "Bad Slug");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();

    await user.clear(slug);
    await user.type(slug, "late-dinner");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith("v1", "m1", { slug: "late-dinner" })
    );
  });

  it("keeps a menu name being typed when a colleague changes the menu (#14996)", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderEditor(queryClient);
    const details = await screen.findByRole("form", { name: "Menu details" });
    await user.type(within(details).getByLabelText("Name"), " and drinks");

    api.getById.mockResolvedValue({
      ...menu,
      slug: "evening",
      status: "INACTIVE",
      updatedAt: "2026-10-19T00:00:00Z",
    });
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(screen.getByLabelText("URL slug")).toHaveValue("evening"));
    expect(screen.getByDisplayValue("Dinner and drinks")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(api.update).toHaveBeenCalledWith("v1", "m1", { name: "Dinner and drinks" });
  });

  it("saves a menu detail changed back before the menu is reread (#14996)", async () => {
    const user = userEvent.setup();
    renderEditor();
    const nameField = within(await screen.findByRole("form", { name: "Menu details" }));
    const name = () => nameField.getByLabelText("Name");
    const save = () => user.click(screen.getByRole("button", { name: "Save changes" }));
    const savedAs = (value: string) => ({ ...menu, name: value });
    let finishFirst: (value: unknown) => void = () => {};
    api.update.mockReturnValueOnce(new Promise((resolve) => (finishFirst = resolve)));
    // The reread after the save never answers.
    api.getById.mockReturnValue(new Promise(() => {}));

    await user.type(name(), " and drinks");
    await save();
    // Back to the old name while the save is still out.
    await user.clear(name());
    await user.type(name(), "Dinner");
    await act(async () => finishFirst(savedAs("Dinner and drinks")));
    expect(name()).toHaveValue("Dinner");
    await save();
    expect(api.update).toHaveBeenLastCalledWith("v1", "m1", { name: "Dinner" });
    expect(api.update).toHaveBeenCalledTimes(2);
  });

  it("keeps typed menu details when a colleague's change is read during the save (#14996)", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderEditor(queryClient);
    const details = within(await screen.findByRole("form", { name: "Menu details" }));
    let finish: (value: unknown) => void = () => {};
    api.update.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await user.type(details.getByLabelText("Name"), " and drinks");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    api.getById.mockResolvedValue({
      ...menu,
      slug: "evening",
      updatedAt: "2026-10-19T00:00:00Z",
    });
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(details.getByLabelText("URL slug")).toHaveValue("evening"));
    expect(details.getByLabelText("Name")).toHaveValue("Dinner and drinks");

    await act(async () => finish(menu));
    expect(details.getByLabelText("Name")).toHaveValue("Dinner and drinks");
    // The save counts for the name, so nothing is left to send.
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(api.update).toHaveBeenCalledTimes(1);
  });

  it("sends a menu detail again after a failed save (#14996)", async () => {
    const user = userEvent.setup();
    renderEditor();
    api.update.mockRejectedValueOnce(new Error("offline"));
    const details = within(await screen.findByRole("form", { name: "Menu details" }));
    await user.type(details.getByLabelText("Name"), " and drinks");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    // Beside Save: the top of the editor is off screen from here.
    expect(await details.findByRole("alert")).toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(api.update).toHaveBeenCalledTimes(2);
    expect(api.update).toHaveBeenLastCalledWith("v1", "m1", { name: "Dinner and drinks" });
  });

  it("closes a section rename that changed nothing without saving", async () => {
    const user = userEvent.setup();
    renderEditor();
    await user.click(await screen.findByRole("button", { name: "Rename Starters" }));
    const form = screen.getByDisplayValue("Starters").closest("form") as HTMLElement;
    await user.click(within(form).getByRole("button", { name: "Save changes" }));
    expect(screen.queryByDisplayValue("Starters")).not.toBeInTheDocument();
    expect(api.updateSection).not.toHaveBeenCalled();
  });

  it("discards a half-typed dish edit on Cancel", async () => {
    const user = userEvent.setup();
    renderEditor();

    const row = () => screen.getByText("Soup").closest("li") as HTMLElement;
    await user.click(await screen.findByRole("button", { name: "Edit Soup" }));
    const price = () =>
      within(
        screen.getByLabelText("Price (USD)", { selector: "li input" }).closest("li") as HTMLElement
      ).getByLabelText("Price (USD)");
    await user.clear(price());
    await user.type(price(), "abc");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(within(row()).getByRole("button", { name: "Edit Soup" }));

    expect(price()).toHaveValue("8.50");
    expect(screen.getByRole("button", { name: "Save dish" })).toBeEnabled();
  });

  it("keeps the dish edit open with draft intact when updateItem fails, and closes on success", async () => {
    const user = userEvent.setup();
    api.updateItem.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce({
      id: "i1",
      name: "Wild Mushroom Soup",
      description: null,
      priceCents: 850,
      status: "AVAILABLE",
      displayOrder: 0,
    });
    renderEditor();

    await user.click(await screen.findByRole("button", { name: "Edit Soup" }));
    const nameInput = screen.getByLabelText("Dish name", { selector: "li input" });
    await user.clear(nameInput);
    await user.type(nameInput, "Wild Mushroom Soup");
    await user.click(screen.getByRole("button", { name: "Save dish" }));

    await waitFor(() => expect(api.updateItem).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText("Dish name", { selector: "li input" })).toHaveValue(
      "Wild Mushroom Soup"
    );

    await user.click(screen.getByRole("button", { name: "Save dish" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Save dish" })).not.toBeInTheDocument()
    );
  });

  it("starts a dish edit from the live dish and sends only what was changed", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderEditor(queryClient);
    await screen.findByText("$8.50");
    const colleagueSaves = async (soup: ReturnType<typeof item>) => {
      const [starters, mains] = menu.sections;
      api.getById.mockResolvedValue({
        ...menu,
        sections: [{ ...starters, items: [soup, item("i2", "Bread", 400)] }, mains],
      });
      await act(() => queryClient.invalidateQueries());
    };
    await colleagueSaves(item("i1", "Onion soup", 950));

    await user.click(await screen.findByRole("button", { name: "Edit Onion soup" }));
    const nameInput = screen.getByLabelText("Dish name", { selector: "li input" });
    expect(nameInput).toHaveValue("Onion soup");
    await user.type(nameInput, " (v)");
    // Changed again while this edit is open: the new price must not be put back either.
    await colleagueSaves(item("i1", "Onion soup", 1050));
    await user.click(screen.getByRole("button", { name: "Save dish" }));

    expect(api.updateItem).toHaveBeenCalledWith("v1", "m1", "s1", "i1", { name: "Onion soup (v)" });
  });

  it("closes a dish edit that changed nothing without saving", async () => {
    const user = userEvent.setup();
    renderEditor();
    await user.click(await screen.findByRole("button", { name: "Edit Soup" }));
    await user.click(screen.getByRole("button", { name: "Save dish" }));
    expect(screen.queryByRole("button", { name: "Save dish" })).not.toBeInTheDocument();
    expect(api.updateItem).not.toHaveBeenCalled();
  });

  it("clears AddItemForm inputs on success and preserves them on failure", async () => {
    const user = userEvent.setup();
    api.createItem.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce({
      id: "i99",
      name: "Steak",
      description: null,
      priceCents: 1250,
      status: "AVAILABLE",
      displayOrder: 1,
    });
    renderEditor();

    const form = await screen.findByRole("form", { name: "Add a dish to Mains" });
    const nameInput = within(form).getByLabelText("Dish name");
    const priceInput = within(form).getByLabelText("Price (USD)");
    await user.type(nameInput, "Steak");
    await user.type(priceInput, "12.50");
    await user.click(within(form).getByRole("button", { name: "Add dish" }));

    await waitFor(() => expect(api.createItem).toHaveBeenCalledTimes(1));
    expect(nameInput).toHaveValue("Steak");
    expect(priceInput).toHaveValue("12.50");

    await user.click(within(form).getByRole("button", { name: "Add dish" }));
    await waitFor(() => expect(nameInput).toHaveValue(""));
    expect(within(form).getByLabelText("Price (USD)")).toHaveValue("");
  });

  it("passes axe", async () => {
    const { container } = renderEditor();
    await screen.findByRole("heading", { name: "Starters" });

    const results = await axe(container, { rules: { "color-contrast": { enabled: false } } });

    expect(results.violations).toEqual([]);
  });

  it("ignores synchronous double-submit in AddItemForm while creating a dish", async () => {
    const resolvers: Array<(value: unknown) => void> = [];
    api.createItem.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        })
    );
    const user = userEvent.setup();
    renderEditor();

    const form = await screen.findByRole("form", { name: "Add a dish to Mains" });
    await user.type(within(form).getByLabelText("Dish name"), "Steak");
    await user.type(within(form).getByLabelText("Price (USD)"), "12.50");
    const btn = within(form).getByRole("button", { name: "Add dish" });
    act(() => {
      btn.click();
      btn.click();
    });

    await waitFor(() => expect(api.createItem.mock.calls.length).toBeGreaterThanOrEqual(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(api.createItem).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!(item("i99", "Steak", 1250));
    });
    await waitFor(() => expect(within(form).getByLabelText("Dish name")).toHaveValue(""));

    await user.type(within(form).getByLabelText("Dish name"), "Fish");
    await user.type(within(form).getByLabelText("Price (USD)"), "15.00");
    await user.click(within(form).getByRole("button", { name: "Add dish" }));
    await waitFor(() => expect(api.createItem).toHaveBeenCalledTimes(2));
  });

  it("ignores synchronous double-submit in AddSectionForm while creating a section", async () => {
    const resolvers: Array<() => void> = [];
    api.createSection.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve);
        })
    );
    const user = userEvent.setup();
    renderEditor();

    const input = await screen.findByLabelText("Section name");
    await user.type(input, "Desserts");
    const btn = screen.getByRole("button", { name: "Add section" });
    act(() => {
      btn.click();
      btn.click();
    });

    await waitFor(() => expect(api.createSection.mock.calls.length).toBeGreaterThanOrEqual(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(api.createSection).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!();
    });
    await waitFor(() => expect(screen.getByLabelText("Section name")).toHaveValue(""));

    await user.type(screen.getByLabelText("Section name"), "Drinks");
    await user.click(screen.getByRole("button", { name: "Add section" }));
    await waitFor(() => expect(api.createSection).toHaveBeenCalledTimes(2));
  });

  it("ignores synchronous double-click while confirming section deletion", async () => {
    const resolvers: Array<() => void> = [];
    api.deleteSection.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve);
        })
    );
    renderEditor();

    fireEvent.click(await screen.findByRole("button", { name: "Delete section Mains" }));
    const confirmBtn = await screen.findByRole("button", { name: "Delete" });
    act(() => {
      confirmBtn.click();
      confirmBtn.click();
    });

    await waitFor(() => expect(api.deleteSection.mock.calls.length).toBeGreaterThanOrEqual(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(api.deleteSection).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!();
    });

    fireEvent.click(screen.getByRole("button", { name: "Delete section Starters" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.deleteSection).toHaveBeenCalledTimes(2));
  });

  it("ignores synchronous double-submit in MenuItemRow while saving a dish edit", async () => {
    const resolvers: Array<(value: unknown) => void> = [];
    api.updateItem.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        })
    );
    renderEditor();

    const rename = () =>
      fireEvent.change(screen.getByLabelText("Dish name", { selector: "li input" }), {
        target: { value: "Leek soup" },
      });
    fireEvent.click(await screen.findByRole("button", { name: "Edit Soup" }));
    rename();
    const saveBtn = screen.getByRole("button", { name: "Save dish" });
    act(() => {
      saveBtn.click();
      saveBtn.click();
    });

    await waitFor(() => expect(api.updateItem.mock.calls.length).toBeGreaterThanOrEqual(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(api.updateItem).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!(item("i1", "Soup", 850));
    });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Save dish" })).not.toBeInTheDocument()
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit Soup" }));
    rename();
    fireEvent.click(screen.getByRole("button", { name: "Save dish" }));
    await waitFor(() => expect(api.updateItem).toHaveBeenCalledTimes(2));
  });

  it("ignores synchronous double-submit in SectionCard while renaming a section", async () => {
    const resolvers: Array<(value: unknown) => void> = [];
    api.updateSection.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        })
    );
    renderEditor();

    fireEvent.click(await screen.findByRole("button", { name: "Rename Starters" }));
    const rename = () =>
      fireEvent.change(screen.getByDisplayValue("Starters"), { target: { value: "Small plates" } });
    rename();
    // The section's own Save comes before the menu details' one.
    const saveBtn = screen.getAllByRole("button", { name: "Save changes" })[0]!;
    act(() => {
      saveBtn.click();
      saveBtn.click();
    });

    await waitFor(() => expect(api.updateSection.mock.calls.length).toBeGreaterThanOrEqual(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(api.updateSection).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!(undefined);
    });
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Starters" })).toBeInTheDocument()
    );

    fireEvent.click(screen.getByRole("button", { name: "Rename Starters" }));
    rename();
    fireEvent.click(screen.getAllByRole("button", { name: "Save changes" })[0]!);
    await waitFor(() => expect(api.updateSection).toHaveBeenCalledTimes(2));
  });

  it("forgets a cancelled section rename when Rename is opened again", async () => {
    renderEditor();

    fireEvent.click(await screen.findByRole("button", { name: "Rename Starters" }));
    fireEvent.change(screen.getByDisplayValue("Starters"), { target: { value: "Scrapped" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Rename Starters" }));

    expect(screen.queryByDisplayValue("Scrapped")).not.toBeInTheDocument();
    expect(screen.getByDisplayValue("Starters")).toBeInTheDocument();
  });
});
