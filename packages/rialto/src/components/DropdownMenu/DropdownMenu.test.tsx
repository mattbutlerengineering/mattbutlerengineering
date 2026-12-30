/**
 * Unit tests for the DropdownMenu component.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DropdownMenu } from "./DropdownMenu";
import { Button } from "../Button/Button";

const user = userEvent.setup();

const basicItems = [
  { id: "edit", label: "Edit", onSelect: vi.fn() },
  { id: "copy", label: "Copy", onSelect: vi.fn() },
  { id: "delete", label: "Delete", destructive: true, onSelect: vi.fn() },
];

describe("DropdownMenu", () => {
  beforeEach(() => {
    basicItems.forEach((item) => (item.onSelect as ReturnType<typeof vi.fn>).mockReset());
  });

  it("does not show menu items by default", () => {
    render(<DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} />);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.queryByText("Edit")).not.toBeInTheDocument();
  });

  it("shows menu when trigger is clicked", async () => {
    render(<DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} />);
    await user.click(screen.getByRole("button", { name: /actions/i }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByText("Edit")).toBeInTheDocument();
    expect(screen.getByText("Copy")).toBeInTheDocument();
    expect(screen.getByText("Delete")).toBeInTheDocument();
  });

  it('opens below the trigger by default and above it with side="top"', async () => {
    const { unmount } = render(
      <DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} />
    );
    await user.click(screen.getByRole("button", { name: /actions/i }));
    expect(screen.getByRole("menu")).toHaveAttribute("data-side", "bottom");
    unmount();

    render(<DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} side="top" />);
    await user.click(screen.getByRole("button", { name: /actions/i }));
    expect(screen.getByRole("menu")).toHaveAttribute("data-side", "top");
  });

  it("closes when trigger is clicked again", async () => {
    render(<DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} />);
    const btn = screen.getByRole("button", { name: /actions/i });
    await user.click(btn);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await user.click(btn);
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  });

  it("calls onSelect and closes when item is clicked", async () => {
    render(<DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} />);
    await user.click(screen.getByRole("button", { name: /actions/i }));
    await user.click(screen.getByRole("menuitem", { name: /edit/i }));
    expect(basicItems[0]!.onSelect).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  });

  it("closes on Escape key", async () => {
    render(<DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} />);
    await user.click(screen.getByRole("button", { name: /actions/i }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  });

  it("closes when clicking outside", async () => {
    render(
      <div>
        <DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} />
        <p>Outside</p>
      </div>
    );
    await user.click(screen.getByRole("button", { name: /actions/i }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await user.click(screen.getByText("Outside"));
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  });

  it("keyboard: Enter opens menu from trigger", () => {
    render(<DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} />);
    const btn = screen.getByRole("button", { name: /actions/i });
    // Fire keydown on the presentation div (parent of the trigger button)
    const presentationDiv = btn.parentElement!;
    act(() => btn.focus());
    fireEvent.keyDown(presentationDiv, { key: "Enter" });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    // First item should be active (data-active=true)
    expect(screen.getByRole("menuitem", { name: /edit/i })).toHaveAttribute("data-active", "true");
  });

  it("keyboard: ArrowDown on the focused trigger opens on the first enabled item", () => {
    render(<DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} />);
    const btn = screen.getByRole("button", { name: /actions/i });
    act(() => btn.focus());
    // The key lands on the trigger itself, the same path as Tab then ArrowDown.
    fireEvent.keyDown(btn, { key: "ArrowDown" });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    const first = screen.getByRole("menuitem", { name: /edit/i });
    expect(first).toHaveAttribute("data-active", "true");
    expect(first).toHaveFocus();
    expect(btn).toHaveAttribute("aria-expanded", "true");
    basicItems.forEach((item) => expect(item.onSelect).not.toHaveBeenCalled());
  });

  it("keyboard: ArrowDown from the trigger moves inside the menu instead of toggling it shut", async () => {
    const onClick = vi.fn();
    render(
      <DropdownMenu trigger={<Button onClick={onClick}>Actions</Button>} items={basicItems} />
    );
    const btn = screen.getByRole("button", { name: /actions/i });
    btn.focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: /edit/i })).toHaveFocus();
    expect(onClick).not.toHaveBeenCalled();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /copy/i })).toHaveFocus();
    expect(btn).toHaveAttribute("aria-expanded", "true");
    expect(onClick).not.toHaveBeenCalled();
  });

  it("keyboard: ArrowDown on the trigger skips a leading disabled item", () => {
    render(
      <DropdownMenu
        trigger={<Button>Actions</Button>}
        items={[
          { id: "disabled", label: "Disabled", disabled: true, onSelect: vi.fn() },
          { id: "edit", label: "Edit", onSelect: vi.fn() },
          { id: "copy", label: "Copy", onSelect: vi.fn() },
        ]}
      />
    );
    const btn = screen.getByRole("button", { name: /actions/i });
    act(() => btn.focus());
    fireEvent.keyDown(btn, { key: "ArrowDown" });
    const edit = screen.getByRole("menuitem", { name: /^edit$/i });
    expect(edit).toHaveAttribute("data-active", "true");
    expect(edit).toHaveFocus();
    expect(screen.getByRole("menuitem", { name: /disabled/i })).toHaveAttribute(
      "data-active",
      "false"
    );
  });

  it("keyboard: ArrowDown on a disabled trigger leaves the menu closed", () => {
    render(<DropdownMenu trigger={<Button disabled>Actions</Button>} items={basicItems} />);
    const btn = screen.getByRole("button", { name: /actions/i });
    fireEvent.keyDown(btn, { key: "ArrowDown" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("keyboard: ArrowDown opens a non-button trigger on the first item", () => {
    render(
      <DropdownMenu
        trigger={
          <span role="button" tabIndex={0}>
            Actions
          </span>
        }
        items={basicItems}
      />
    );
    const trigger = screen.getByRole("button", { name: /actions/i });
    act(() => trigger.focus());
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: /edit/i })).toHaveFocus();
  });

  it("keyboard: ArrowDown/ArrowUp navigates items (data-active)", () => {
    render(<DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} />);
    const btn = screen.getByRole("button", { name: /actions/i });
    const presentationDiv = btn.parentElement!;
    act(() => btn.focus());
    // Open the menu first
    fireEvent.keyDown(presentationDiv, { key: "Enter" });
    expect(screen.getByRole("menuitem", { name: /edit/i })).toHaveAttribute("data-active", "true");
    const menu = screen.getByRole("menu");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: /copy/i })).toHaveAttribute("data-active", "true");
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(screen.getByRole("menuitem", { name: /edit/i })).toHaveAttribute("data-active", "true");
  });

  it("keyboard: Home/End jumps to first/last item (data-active)", () => {
    render(<DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} />);
    const btn = screen.getByRole("button", { name: /actions/i });
    const presentationDiv = btn.parentElement!;
    act(() => btn.focus());
    fireEvent.keyDown(presentationDiv, { key: "Enter" });
    const menu = screen.getByRole("menu");
    fireEvent.keyDown(menu, { key: "End" });
    expect(screen.getByRole("menuitem", { name: /delete/i })).toHaveAttribute(
      "data-active",
      "true"
    );
    fireEvent.keyDown(menu, { key: "Home" });
    expect(screen.getByRole("menuitem", { name: /edit/i })).toHaveAttribute("data-active", "true");
  });

  it("keyboard: Enter selects active item and closes", async () => {
    render(<DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} />);
    const btn = screen.getByRole("button", { name: /actions/i });
    const presentationDiv = btn.parentElement!;
    act(() => btn.focus());
    fireEvent.keyDown(presentationDiv, { key: "Enter" });
    const menu = screen.getByRole("menu");
    // Edit is active (index 0), press Enter
    fireEvent.keyDown(menu, { key: "Enter" });
    expect(basicItems[0]!.onSelect).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  });

  it("renders dividers", async () => {
    render(
      <DropdownMenu
        trigger={<Button>Actions</Button>}
        items={[
          { id: "edit", label: "Edit", onSelect: vi.fn() },
          { type: "divider" },
          { id: "delete", label: "Delete", onSelect: vi.fn() },
        ]}
      />
    );
    await user.click(screen.getByRole("button", { name: /actions/i }));
    expect(screen.getByRole("separator")).toBeInTheDocument();
  });

  it("renders section labels", async () => {
    render(
      <DropdownMenu
        trigger={<Button>Actions</Button>}
        items={[
          { type: "label", label: "File" },
          { id: "save", label: "Save", onSelect: vi.fn() },
        ]}
      />
    );
    await user.click(screen.getByRole("button", { name: /actions/i }));
    expect(screen.getByText("File")).toBeInTheDocument();
  });

  it("skips disabled items in keyboard navigation", () => {
    render(
      <DropdownMenu
        trigger={<Button>Actions</Button>}
        items={[
          { id: "edit", label: "Edit", onSelect: vi.fn() },
          { id: "disabled", label: "Disabled", disabled: true, onSelect: vi.fn() },
          { id: "copy", label: "Copy", onSelect: vi.fn() },
        ]}
      />
    );
    const btn = screen.getByRole("button", { name: /actions/i });
    const presentationDiv = btn.parentElement!;
    act(() => btn.focus());
    fireEvent.keyDown(presentationDiv, { key: "Enter" });
    // Edit is active (index 0)
    expect(screen.getByRole("menuitem", { name: /edit/i })).toHaveAttribute("data-active", "true");
    const menu = screen.getByRole("menu");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    // Should skip disabled (index 1) and go to Copy (index 2)
    expect(screen.getByRole("menuitem", { name: /copy/i })).toHaveAttribute("data-active", "true");
  });

  it("does not call onSelect for disabled items", async () => {
    const onSelect = vi.fn();
    render(
      <DropdownMenu
        trigger={<Button>Actions</Button>}
        items={[{ id: "disabled", label: "Disabled", disabled: true, onSelect }]}
      />
    );
    await user.click(screen.getByRole("button", { name: /actions/i }));
    await user.click(screen.getByRole("menuitem", { name: /disabled/i }));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it.each([
    ["a label", () => screen.getByText("Clipboard")],
    ["a divider", () => screen.getByRole("separator")],
    ["the menu's padding", () => screen.getByRole("menu")],
  ])("keeps arrow keys working after pressing %s", async (_name, target) => {
    render(
      <DropdownMenu
        trigger={<Button>Actions</Button>}
        items={[
          { type: "label", label: "Clipboard" },
          { id: "copy", label: "Copy" },
          { type: "divider" },
          { id: "paste", label: "Paste" },
        ]}
      />
    );
    await user.click(screen.getByRole("button", { name: /actions/i }));
    await user.click(target());
    expect(screen.getByRole("menuitem", { name: /copy/i })).toHaveFocus();

    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: /paste/i })).toHaveFocus();
  });

  it("keeps keyboard focus in the open menu after a click on a disabled item", async () => {
    const onSelect = vi.fn();
    render(
      <DropdownMenu
        trigger={<Button>Actions</Button>}
        items={[
          { id: "copy", label: "Copy", onSelect },
          { id: "archive", label: "Archive", disabled: true, onSelect },
          { id: "paste", label: "Paste", onSelect },
        ]}
      />
    );
    await user.click(screen.getByRole("button", { name: /actions/i }));
    const copy = screen.getByRole("menuitem", { name: /copy/i });
    expect(copy).toHaveFocus();

    await user.click(screen.getByRole("menuitem", { name: /archive/i }));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(copy).toHaveFocus();

    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: /paste/i })).toHaveFocus();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("button", { name: /actions/i })).toHaveFocus());
  });

  it("sets aria-haspopup=menu on trigger", () => {
    render(<DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} />);
    expect(screen.getByRole("button", { name: /actions/i })).toHaveAttribute(
      "aria-haspopup",
      "menu"
    );
  });

  it("sets aria-expanded on trigger", async () => {
    render(<DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} />);
    const btn = screen.getByRole("button", { name: /actions/i });
    expect(btn).toHaveAttribute("aria-expanded", "false");
    await user.click(btn);
    expect(btn).toHaveAttribute("aria-expanded", "true");
  });

  it("wraps arrow navigation at end", () => {
    render(
      <DropdownMenu
        trigger={<Button>Actions</Button>}
        items={[
          { id: "a", label: "Alpha", onSelect: vi.fn() },
          { id: "b", label: "Beta", onSelect: vi.fn() },
        ]}
      />
    );
    const btn = screen.getByRole("button", { name: /actions/i });
    const presentationDiv = btn.parentElement!;
    act(() => btn.focus());
    fireEvent.keyDown(presentationDiv, { key: "Enter" });
    // Alpha is active (index 0)
    expect(screen.getByRole("menuitem", { name: /alpha/i })).toHaveAttribute("data-active", "true");
    const menu = screen.getByRole("menu");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: /beta/i })).toHaveAttribute("data-active", "true");
    // At last item, ArrowDown wraps to first
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: /alpha/i })).toHaveAttribute("data-active", "true");
  });

  it("hover does not hijack keyboard active-index unless the pointer moved", () => {
    render(<DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} />);
    const btn = screen.getByRole("button", { name: /actions/i });
    const presentationDiv = btn.parentElement!;
    act(() => btn.focus());
    fireEvent.keyDown(presentationDiv, { key: "Enter" });

    const edit = screen.getByRole("menuitem", { name: /edit/i });
    const copy = screen.getByRole("menuitem", { name: /copy/i });
    expect(edit).toHaveAttribute("data-active", "true");

    // A resting cursor (no pointer movement) must not steal the active index
    // from keyboard navigation — React derives onMouseEnter from mouseover.
    fireEvent.mouseOver(copy);
    expect(edit).toHaveAttribute("data-active", "true");
    expect(copy).toHaveAttribute("data-active", "false");

    // Genuine pointer travel past the threshold re-enables hover activation.
    fireEvent.mouseMove(document, { clientX: 0, clientY: 0 });
    fireEvent.mouseMove(document, { clientX: 40, clientY: 40 });
    fireEvent.mouseOver(copy);
    expect(copy).toHaveAttribute("data-active", "true");
    expect(edit).toHaveAttribute("data-active", "false");
  });

  describe("trigger wrapping (a11y iteration 3)", () => {
    it("calls the consumer's onClick when the trigger is activated by keyboard", async () => {
      const onClick = vi.fn();
      render(
        <DropdownMenu trigger={<Button onClick={onClick}>Actions</Button>} items={basicItems} />
      );
      const btn = screen.getByRole("button", { name: /actions/i });
      btn.focus();
      await user.keyboard("{Enter}");
      expect(onClick).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });

    it("links the trigger to the open menu with aria-controls and names the menu from the trigger", async () => {
      render(<DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} />);
      const btn = screen.getByRole("button", { name: /actions/i });
      expect(btn).not.toHaveAttribute("aria-controls");
      await user.click(btn);
      const menu = screen.getByRole("menu", { name: /actions/i });
      expect(btn).toHaveAttribute("aria-controls", menu.id);
    });

    it("keeps a consumer-supplied trigger id when naming the menu", async () => {
      render(
        <DropdownMenu trigger={<button id="my-trigger">Actions</button>} items={basicItems} />
      );
      await user.click(screen.getByRole("button", { name: /actions/i }));
      expect(screen.getByRole("menu")).toHaveAttribute("aria-labelledby", "my-trigger");
      expect(screen.getByRole("button", { name: /actions/i })).toHaveAttribute("id", "my-trigger");
    });

    it("returns focus to the trigger (not a menu item) on Escape and after selecting an item (#5618)", async () => {
      render(<DropdownMenu trigger={<Button>Actions</Button>} items={basicItems} />);
      const btn = screen.getByRole("button", { name: /actions/i });
      await user.click(btn);
      expect(screen.getByRole("menuitem", { name: /edit/i })).toHaveFocus();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(btn).toHaveFocus());
      await user.click(btn);
      await user.keyboard("{Enter}");
      await waitFor(() => expect(btn).toHaveFocus());
    });

    it("Enter keydown on a native-button trigger opens the menu once and selects nothing", () => {
      const onClick = vi.fn();
      render(
        <DropdownMenu trigger={<Button onClick={onClick}>Actions</Button>} items={basicItems} />
      );
      const btn = screen.getByRole("button", { name: /actions/i });
      act(() => btn.focus());
      fireEvent.keyDown(btn, { key: "Enter" });
      expect(screen.getByRole("menu")).toBeInTheDocument();
      expect(btn).toHaveAttribute("aria-expanded", "true");
      expect(onClick).toHaveBeenCalledTimes(1);
      basicItems.forEach((item) => expect(item.onSelect).not.toHaveBeenCalled());
    });

    it("warns in development when the trigger has no meaningful accessible name", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      render(<DropdownMenu trigger={<Button>•••</Button>} items={basicItems} />);
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/DropdownMenu:.*accessible name/i));
      warn.mockRestore();
    });

    it("does not warn when the trigger has a descriptive accessible name", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      render(
        <DropdownMenu
          trigger={<Button aria-label="Actions for FP1 — Fiorano">•••</Button>}
          items={basicItems}
        />
      );
      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    it("ignores ArrowDown/ArrowUp/Home/End safely when all items are disabled", async () => {
      render(
        <DropdownMenu
          trigger={<Button>Actions</Button>}
          items={[{ id: "d1", label: "Disabled", disabled: true, onSelect: vi.fn() }]}
        />
      );
      await user.click(screen.getByRole("button", { name: /actions/i }));
      await user.keyboard("{ArrowDown}{ArrowUp}{Home}{End}");
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });
  });
});
