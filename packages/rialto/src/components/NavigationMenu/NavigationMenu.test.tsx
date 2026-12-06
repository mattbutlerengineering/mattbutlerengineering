import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { afterEach, vi } from "vitest";
import { NavigationMenu } from "./NavigationMenu";
import type { NavItem } from "./NavigationMenu";

const items: NavItem[] = [
  { label: "Home", href: "/" },
  {
    label: "Products",
    children: [
      { label: "Widgets", href: "/widgets" },
      { label: "Gadgets", href: "/gadgets" },
    ],
  },
  { label: "About", href: "/about" },
];

describe("NavigationMenu", () => {
  describe("rendering", () => {
    it("renders as nav with aria-label", () => {
      render(<NavigationMenu items={items} />);
      expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
    });

    it("renders leaf link items", () => {
      render(<NavigationMenu items={items} />);
      expect(screen.getByRole("link", { name: "Home" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "About" })).toBeInTheDocument();
    });

    it("renders parent item as a button with aria-haspopup=menu", () => {
      render(<NavigationMenu items={items} />);
      expect(screen.getByRole("button", { name: /products/i })).toHaveAttribute(
        "aria-haspopup",
        "menu"
      );
    });

    it("does not show dropdown by default", () => {
      render(<NavigationMenu items={items} />);
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });
  });

  describe("focus interactions", () => {
    it("shows dropdown after focus (onFocus schedules open)", async () => {
      render(<NavigationMenu items={items} />);
      const trigger = screen.getByRole("button", { name: /products/i });
      // onFocus triggers startOpen with OPEN_DELAY = 200ms
      fireEvent.focus(trigger);
      await waitFor(() => expect(screen.getByRole("menu")).toBeInTheDocument(), { timeout: 1000 });
      expect(screen.getByRole("menuitem", { name: "Widgets" })).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: "Gadgets" })).toBeInTheDocument();
    });

    it("hides dropdown after blur (onBlur schedules close)", async () => {
      render(<NavigationMenu items={items} />);
      const trigger = screen.getByRole("button", { name: /products/i });
      fireEvent.focus(trigger);
      await waitFor(() => expect(screen.getByRole("menu")).toBeInTheDocument(), { timeout: 1000 });

      fireEvent.blur(trigger);
      await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument(), {
        timeout: 1000,
      });
    });
  });

  describe("keyboard opens a closed dropdown", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it.each(["Enter", " "])("opens on %s before the hover/focus delay", (key) => {
      vi.useFakeTimers();
      render(<NavigationMenu items={items} />);
      const trigger = screen.getByRole("button", { name: /products/i });
      act(() => {
        trigger.focus();
      });
      // Focus alone only schedules the 200ms open. The key must open now.
      act(() => {
        vi.advanceTimersByTime(199);
      });
      expect(trigger).toHaveAttribute("aria-expanded", "false");

      fireEvent.keyDown(trigger, { key });

      expect(trigger).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("menu")).toBeInTheDocument();
      expect(document.activeElement).toBe(trigger);
    });

    it("ArrowDown opens the menu and moves focus into the first item", () => {
      vi.useFakeTimers();
      render(<NavigationMenu items={items} />);
      const trigger = screen.getByRole("button", { name: /products/i });
      act(() => {
        trigger.focus();
      });

      fireEvent.keyDown(trigger, { key: "ArrowDown" });

      expect(trigger).toHaveAttribute("aria-expanded", "true");
      expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Widgets" }));
      // Moving focus into the panel blurs the trigger; that must not dismiss.
      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(screen.getByRole("menu")).toBeInTheDocument();
      expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Widgets" }));
    });

    it.each(["Enter", " "])("closes on a second %s from the trigger and does not reopen", (key) => {
      vi.useFakeTimers();
      render(<NavigationMenu items={items} />);
      const trigger = screen.getByRole("button", { name: /products/i });
      act(() => {
        trigger.focus();
      });
      fireEvent.keyDown(trigger, { key });
      expect(trigger).toHaveAttribute("aria-expanded", "true");
      expect(document.activeElement).toBe(trigger);

      fireEvent.keyDown(trigger, { key });

      expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(document.activeElement).toBe(trigger);
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(document.activeElement).toBe(trigger);
    });

    it("keeps a hover-opened menu open on the first click and closes it on the second", () => {
      vi.useFakeTimers();
      render(<NavigationMenu items={items} />);
      const trigger = screen.getByRole("button", { name: /products/i });
      const wrapper = trigger.parentElement!;
      // A click moves the pointer onto the trigger first. Hover's 200ms open
      // wins that race, then the click used to toggle the menu shut.
      fireEvent.mouseEnter(wrapper);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(trigger).toHaveAttribute("aria-expanded", "true");

      // mousedown focuses the trigger before click, which arms another open.
      fireEvent.focus(trigger);
      fireEvent.click(trigger);

      expect(trigger).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("menu")).toBeInTheDocument();
      for (const elapsed of [100, 300, 600]) {
        act(() => {
          vi.advanceTimersByTime(elapsed);
        });
        expect(trigger).toHaveAttribute("aria-expanded", "true");
      }

      fireEvent.click(trigger);

      expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    it("opens on a click that lands before the hover delay, and the next click closes it", () => {
      vi.useFakeTimers();
      render(<NavigationMenu items={items} />);
      const trigger = screen.getByRole("button", { name: /products/i });
      fireEvent.mouseEnter(trigger.parentElement!);
      act(() => {
        vi.advanceTimersByTime(50);
      });
      expect(trigger).toHaveAttribute("aria-expanded", "false");

      fireEvent.focus(trigger);
      fireEvent.click(trigger);

      expect(trigger).toHaveAttribute("aria-expanded", "true");
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(trigger).toHaveAttribute("aria-expanded", "true");

      fireEvent.click(trigger);
      expect(trigger).toHaveAttribute("aria-expanded", "false");
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(trigger).toHaveAttribute("aria-expanded", "false");
    });

    it("still closes a hover-opened menu when the pointer leaves", () => {
      vi.useFakeTimers();
      render(<NavigationMenu items={items} />);
      const trigger = screen.getByRole("button", { name: /products/i });
      const wrapper = trigger.parentElement!;
      fireEvent.mouseEnter(wrapper);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(trigger).toHaveAttribute("aria-expanded", "true");

      fireEvent.mouseLeave(wrapper);
      act(() => {
        vi.advanceTimersByTime(150);
      });
      expect(trigger).toHaveAttribute("aria-expanded", "false");
    });

    it("keeps the menu a second trigger just opened after the first trigger blurs", () => {
      vi.useFakeTimers();
      render(
        <NavigationMenu
          items={[
            { label: "Telemetry", children: [{ label: "Live Data", href: "/live" }] },
            { label: "Configuration", children: [{ label: "Aero", href: "/aero" }] },
          ]}
        />
      );
      const first = screen.getByRole("button", { name: "Telemetry" });
      const second = screen.getByRole("button", { name: "Configuration" });
      fireEvent.mouseEnter(first.parentElement!);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      fireEvent.click(first);
      expect(first).toHaveAttribute("aria-expanded", "true");

      // Moving the pointer and the click both blur the trigger that was open.
      // Its close timer must not shut the menu this click just opened.
      fireEvent.mouseLeave(first.parentElement!);
      fireEvent.mouseEnter(second.parentElement!);
      fireEvent.blur(first);
      fireEvent.focus(second);
      fireEvent.click(second);

      expect(second).toHaveAttribute("aria-expanded", "true");
      expect(first).toHaveAttribute("aria-expanded", "false");
      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(second).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("menu")).toBeInTheDocument();
    });

    it("lets the pointer leave after the opening click, then hover opens it again", () => {
      vi.useFakeTimers();
      render(<NavigationMenu items={items} />);
      const trigger = screen.getByRole("button", { name: /products/i });
      const wrapper = trigger.parentElement!;
      fireEvent.mouseEnter(wrapper);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      fireEvent.click(trigger);
      expect(trigger).toHaveAttribute("aria-expanded", "true");

      fireEvent.mouseLeave(wrapper);
      act(() => {
        vi.advanceTimersByTime(150);
      });
      expect(trigger).toHaveAttribute("aria-expanded", "false");

      fireEvent.mouseEnter(wrapper);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(trigger).toHaveAttribute("aria-expanded", "true");
    });

    it("closes a hover-opened menu on Enter and does not reopen", () => {
      vi.useFakeTimers();
      render(<NavigationMenu items={items} />);
      const trigger = screen.getByRole("button", { name: /products/i });
      fireEvent.mouseEnter(trigger.parentElement!);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(trigger).toHaveAttribute("aria-expanded", "true");

      fireEvent.keyDown(trigger, { key: "Enter" });

      expect(trigger).toHaveAttribute("aria-expanded", "false");
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(trigger).toHaveAttribute("aria-expanded", "false");
    });

    it("closes a focus-opened menu on click", () => {
      vi.useFakeTimers();
      render(<NavigationMenu items={items} />);
      const trigger = screen.getByRole("button", { name: /products/i });
      fireEvent.focus(trigger);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(trigger).toHaveAttribute("aria-expanded", "true");

      fireEvent.click(trigger);

      expect(trigger).toHaveAttribute("aria-expanded", "false");
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(trigger).toHaveAttribute("aria-expanded", "false");
    });

    it("Escape closes a hover-opened menu when focus is outside it and does not reopen", () => {
      vi.useFakeTimers();
      render(
        <>
          <button type="button">Elsewhere</button>
          <NavigationMenu items={items} />
        </>
      );
      const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
      act(() => {
        elsewhere.focus();
      });
      const trigger = screen.getByRole("button", { name: /products/i });
      fireEvent.mouseEnter(trigger.parentElement!);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.getByRole("menu")).toBeInTheDocument();
      expect(document.activeElement).toBe(elsewhere);

      fireEvent.keyDown(document, { key: "Escape" });

      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(document.activeElement).toBe(trigger);
      act(() => {
        vi.advanceTimersByTime(250);
      });
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });
  });

  describe("keyboard navigation into dropdown", () => {
    it("moves focus to the first child menuitem on ArrowDown from the trigger", async () => {
      render(<NavigationMenu items={items} />);
      const trigger = screen.getByRole("button", { name: /products/i });
      fireEvent.focus(trigger);
      await waitFor(() => expect(screen.getByRole("menu")).toBeInTheDocument(), { timeout: 1000 });

      fireEvent.keyDown(trigger, { key: "ArrowDown" });

      expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Widgets" }));
    });
  });

  describe("keyboard focus stays inside the open dropdown", () => {
    const CLOSE_DELAY_PLUS = 400;

    it("keeps the panel open and focus on the menuitem after ArrowDown past CLOSE_DELAY", async () => {
      const user = userEvent.setup();
      render(<NavigationMenu items={items} />);
      await user.tab(); // Home link
      await user.tab(); // Products trigger
      await waitFor(() => expect(screen.getByRole("menu")).toBeInTheDocument(), { timeout: 1000 });

      await user.keyboard("{ArrowDown}");
      vi.useFakeTimers({ shouldAdvanceTime: true });
      await act(() => {
        vi.advanceTimersByTime(CLOSE_DELAY_PLUS);
      });
      vi.useRealTimers();

      expect(screen.getByRole("menu")).toBeInTheDocument();
      expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Widgets" }));

      await user.keyboard("{ArrowDown}");
      vi.useFakeTimers({ shouldAdvanceTime: true });
      await act(() => {
        vi.advanceTimersByTime(CLOSE_DELAY_PLUS);
      });
      vi.useRealTimers();
      expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Gadgets" }));
      await user.keyboard("{Home}");
      expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Widgets" }));
      await user.keyboard("{End}");
      expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Gadgets" }));
      await user.keyboard("{ArrowUp}");
      expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Widgets" }));
    });

    it("closes when focus leaves the trigger and panel", async () => {
      const user = userEvent.setup();
      render(<NavigationMenu items={items} />);
      await user.tab();
      await user.tab();
      await waitFor(() => expect(screen.getByRole("menu")).toBeInTheDocument(), { timeout: 1000 });
      await user.keyboard("{ArrowDown}");
      await user.tab(); // Gadgets (tabIndex -1 skipped) -> leaves to About link
      await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument(), {
        timeout: 1500,
      });
    });

    it("Enter on the open trigger toggles the menu closed and leaves focus there", async () => {
      const user = userEvent.setup();
      render(<NavigationMenu items={items} />);
      await user.tab();
      await user.tab();
      await waitFor(() => expect(screen.getByRole("menu")).toBeInTheDocument(), { timeout: 1000 });
      const trigger = screen.getByRole("button", { name: /products/i });
      expect(trigger).toHaveFocus();

      await user.keyboard("{Enter}");

      await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument(), {
        timeout: 1000,
      });
      expect(trigger).toHaveFocus();
      expect(trigger).toHaveAttribute("aria-expanded", "false");
    });

    it("closes on Escape", async () => {
      const user = userEvent.setup();
      render(<NavigationMenu items={items} />);
      await user.tab();
      await user.tab();
      await waitFor(() => expect(screen.getByRole("menu")).toBeInTheDocument(), { timeout: 1000 });
      await user.keyboard("{ArrowDown}{Escape}");
      await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument(), {
        timeout: 1500,
      });
    });
  });

  describe("aria attributes", () => {
    it("sets aria-expanded=false initially", () => {
      render(<NavigationMenu items={items} />);
      expect(screen.getByRole("button", { name: /products/i })).toHaveAttribute(
        "aria-expanded",
        "false"
      );
    });

    it("sets aria-expanded=true when open", async () => {
      render(<NavigationMenu items={items} />);
      const trigger = screen.getByRole("button", { name: /products/i });
      fireEvent.focus(trigger);
      await waitFor(
        () =>
          expect(screen.getByRole("button", { name: /products/i })).toHaveAttribute(
            "aria-expanded",
            "true"
          ),
        { timeout: 1000 }
      );
    });
  });

  describe("accessibility", () => {
    it("passes axe when closed", async () => {
      const { container } = render(<NavigationMenu items={items} />);
      const results = await axe(container, {
        rules: { "color-contrast": { enabled: false } },
      });
      expect(results).toHaveNoViolations();
    });
  });
});
