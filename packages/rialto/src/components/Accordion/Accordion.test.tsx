import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Accordion } from "./Accordion";
import type { AccordionItem } from "./Accordion";

const items: AccordionItem[] = [
  { id: "a", title: "Section A", content: <p>Content A</p> },
  { id: "b", title: "Section B", content: <p>Content B</p> },
  { id: "c", title: "Section C", content: <p>Content C</p>, disabled: true },
];

describe("Accordion", () => {
  describe("rendering", () => {
    it("renders trigger buttons for each item", () => {
      render(<Accordion items={items} />);
      expect(screen.getByRole("button", { name: "Section A" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Section B" })).toBeInTheDocument();
    });

    it("renders content for defaultOpen items", () => {
      render(<Accordion items={items} defaultOpen={["a"]} />);
      expect(screen.getByText("Content A")).toBeInTheDocument();
    });

    it("does not render content for closed items", () => {
      render(<Accordion items={items} />);
      expect(screen.queryByText("Content A")).not.toBeInTheDocument();
    });

    it("forwards className", () => {
      const { container } = render(<Accordion items={items} className="custom" />);
      expect(container.firstElementChild?.className).toMatch(/custom/);
    });

    it("forwards ref", () => {
      const ref = { current: null as HTMLDivElement | null };
      render(<Accordion items={items} ref={ref} />);
      expect(ref.current).toBeInstanceOf(HTMLDivElement);
    });
  });

  describe("expand/collapse", () => {
    it("expands a panel on click", async () => {
      const user = userEvent.setup();
      render(<Accordion items={items} />);
      await user.click(screen.getByRole("button", { name: "Section A" }));
      expect(screen.getByText("Content A")).toBeInTheDocument();
    });

    it("collapses an open panel on second click", async () => {
      const user = userEvent.setup();
      render(<Accordion items={items} defaultOpen={["a"]} />);
      await user.click(screen.getByRole("button", { name: "Section A" }));
      expect(screen.queryByText("Content A")).not.toBeInTheDocument();
    });

    it("closes previously open panel in single mode (default)", async () => {
      const user = userEvent.setup();
      render(<Accordion items={items} defaultOpen={["a"]} />);
      await user.click(screen.getByRole("button", { name: "Section B" }));
      expect(screen.queryByText("Content A")).not.toBeInTheDocument();
      expect(screen.getByText("Content B")).toBeInTheDocument();
    });

    it("allows multiple open panels in multiple mode", async () => {
      const user = userEvent.setup();
      render(<Accordion items={items} multiple />);
      await user.click(screen.getByRole("button", { name: "Section A" }));
      await user.click(screen.getByRole("button", { name: "Section B" }));
      expect(screen.getByText("Content A")).toBeInTheDocument();
      expect(screen.getByText("Content B")).toBeInTheDocument();
    });
  });

  describe("headingLevel", () => {
    it("wraps triggers in h3 by default", () => {
      const { container } = render(<Accordion items={items} />);
      expect(container.querySelectorAll("h3").length).toBeGreaterThan(0);
    });

    it("wraps triggers in the specified heading level", () => {
      const { container } = render(<Accordion items={items} headingLevel="h2" />);
      expect(container.querySelectorAll("h2").length).toBeGreaterThan(0);
    });
  });

  describe("aria attributes", () => {
    it("sets aria-expanded to false on closed triggers", () => {
      render(<Accordion items={items} />);
      expect(screen.getByRole("button", { name: "Section A" })).toHaveAttribute(
        "aria-expanded",
        "false"
      );
    });

    it("sets aria-expanded to true on open triggers", async () => {
      const user = userEvent.setup();
      render(<Accordion items={items} />);
      await user.click(screen.getByRole("button", { name: "Section A" }));
      expect(screen.getByRole("button", { name: "Section A" })).toHaveAttribute(
        "aria-expanded",
        "true"
      );
    });
  });

  describe("keyboard navigation", () => {
    const navItems: AccordionItem[] = [
      { id: "a", title: "Section A", content: <p>A</p> },
      { id: "b", title: "Section B", content: <p>B</p> },
      { id: "c", title: "Section C", content: <p>C</p> },
    ];

    it("ArrowDown moves focus to next trigger", () => {
      render(<Accordion items={navItems} />);
      const buttons = screen.getAllByRole("button");
      buttons[0]!.focus();
      fireEvent.keyDown(buttons[0]!, { key: "ArrowDown" });
      expect(document.activeElement).toBe(buttons[1]);
    });

    it("ArrowUp moves focus to previous trigger", () => {
      render(<Accordion items={navItems} />);
      const buttons = screen.getAllByRole("button");
      buttons[1]!.focus();
      fireEvent.keyDown(buttons[1]!, { key: "ArrowUp" });
      expect(document.activeElement).toBe(buttons[0]);
    });

    it("Home moves focus to first trigger", () => {
      render(<Accordion items={navItems} />);
      const buttons = screen.getAllByRole("button");
      buttons[2]!.focus();
      fireEvent.keyDown(buttons[2]!, { key: "Home" });
      expect(document.activeElement).toBe(buttons[0]);
    });

    it("End moves focus to last trigger", () => {
      render(<Accordion items={navItems} />);
      const buttons = screen.getAllByRole("button");
      buttons[0]!.focus();
      fireEvent.keyDown(buttons[0]!, { key: "End" });
      expect(document.activeElement).toBe(buttons[2]);
    });

    it("ArrowDown wraps from last to first", () => {
      render(<Accordion items={navItems} />);
      const buttons = screen.getAllByRole("button");
      buttons[2]!.focus();
      fireEvent.keyDown(buttons[2]!, { key: "ArrowDown" });
      expect(document.activeElement).toBe(buttons[0]);
    });

    it("ArrowUp wraps from first to last", () => {
      render(<Accordion items={navItems} />);
      const buttons = screen.getAllByRole("button");
      buttons[0]!.focus();
      fireEvent.keyDown(buttons[0]!, { key: "ArrowUp" });
      expect(document.activeElement).toBe(buttons[2]);
    });

    it("ignores unrecognized keys", () => {
      render(<Accordion items={navItems} />);
      const buttons = screen.getAllByRole("button");
      buttons[0]!.focus();
      fireEvent.keyDown(buttons[0]!, { key: "Tab" });
      expect(document.activeElement).toBe(buttons[0]);
    });

    describe("skipping disabled triggers", () => {
      const mixedItems: AccordionItem[] = [
        { id: "a", title: "Section A", content: <p>A</p>, disabled: true },
        { id: "b", title: "Section B", content: <p>B</p> },
        { id: "c", title: "Section C", content: <p>C</p>, disabled: true },
        { id: "d", title: "Section D", content: <p>D</p> },
        { id: "e", title: "Section E", content: <p>E</p>, disabled: true },
      ];

      it("ArrowDown skips disabled triggers and wraps", () => {
        render(<Accordion items={mixedItems} />);
        const buttons = screen.getAllByRole("button");
        buttons[1]!.focus();
        fireEvent.keyDown(buttons[1]!, { key: "ArrowDown" });
        expect(document.activeElement).toBe(buttons[3]);

        fireEvent.keyDown(buttons[3]!, { key: "ArrowDown" });
        expect(document.activeElement).toBe(buttons[1]);
      });

      it("ArrowUp skips disabled triggers and wraps", () => {
        render(<Accordion items={mixedItems} />);
        const buttons = screen.getAllByRole("button");
        buttons[3]!.focus();
        fireEvent.keyDown(buttons[3]!, { key: "ArrowUp" });
        expect(document.activeElement).toBe(buttons[1]);

        fireEvent.keyDown(buttons[1]!, { key: "ArrowUp" });
        expect(document.activeElement).toBe(buttons[3]);
      });

      it("Home moves focus to first enabled trigger", () => {
        render(<Accordion items={mixedItems} />);
        const buttons = screen.getAllByRole("button");
        buttons[3]!.focus();
        fireEvent.keyDown(buttons[3]!, { key: "Home" });
        expect(document.activeElement).toBe(buttons[1]);
      });

      it("End moves focus to last enabled trigger", () => {
        render(<Accordion items={mixedItems} />);
        const buttons = screen.getAllByRole("button");
        buttons[1]!.focus();
        fireEvent.keyDown(buttons[1]!, { key: "End" });
        expect(document.activeElement).toBe(buttons[3]);
      });

      it("moves from a focused disabled trigger to the nearest enabled trigger", () => {
        render(<Accordion items={mixedItems} />);
        const buttons = screen.getAllByRole("button");
        buttons[2]!.focus();
        fireEvent.keyDown(buttons[2]!, { key: "ArrowDown" });
        expect(document.activeElement).toBe(buttons[3]);

        buttons[2]!.focus();
        fireEvent.keyDown(buttons[2]!, { key: "ArrowUp" });
        expect(document.activeElement).toBe(buttons[1]);

        buttons[2]!.focus();
        fireEvent.keyDown(buttons[2]!, { key: "Home" });
        expect(document.activeElement).toBe(buttons[1]);

        buttons[2]!.focus();
        fireEvent.keyDown(buttons[2]!, { key: "End" });
        expect(document.activeElement).toBe(buttons[3]);
      });

      it("keeps focus unchanged when all items are disabled", () => {
        const allDisabled: AccordionItem[] = [
          { id: "a", title: "Section A", content: <p>A</p>, disabled: true },
          { id: "b", title: "Section B", content: <p>B</p>, disabled: true },
        ];
        render(<Accordion items={allDisabled} />);
        const buttons = screen.getAllByRole("button");
        for (const key of ["ArrowDown", "ArrowUp", "Home", "End"]) {
          buttons[0]!.focus();
          fireEvent.keyDown(buttons[0]!, { key });
          expect(document.activeElement).toBe(buttons[0]);
        }
      });
    });
  });

  describe("disabled items", () => {
    it("renders disabled item with aria-disabled or disabled attribute", () => {
      const { container } = render(<Accordion items={items} />);
      const buttons = container.querySelectorAll("button");
      const lastButton = buttons[buttons.length - 1]!;
      const isDisabled =
        lastButton.disabled ||
        lastButton.getAttribute("aria-disabled") === "true" ||
        lastButton.closest("[aria-disabled='true']") !== null;
      expect(isDisabled).toBe(true);
    });
  });

  describe("a11y iteration 4", () => {
    it("closed triggers carry no aria-controls (panel is not in the DOM)", () => {
      render(<Accordion items={items} />);
      expect(screen.getByRole("button", { name: "Section A" })).not.toHaveAttribute(
        "aria-controls"
      );
    });

    it("open trigger aria-controls resolves to its labelled region", () => {
      render(<Accordion items={items} defaultOpen={["a"]} />);
      const trigger = screen.getByRole("button", { name: "Section A" });
      const controls = trigger.getAttribute("aria-controls");
      expect(controls).toBeTruthy();
      const region = screen.getByRole("region", { name: "Section A" });
      expect(region.id).toBe(controls);
    });
  });

  describe("controlled openIds", () => {
    it("renders panels matching openIds even when defaultOpen differs", () => {
      render(<Accordion items={items} openIds={["b"]} defaultOpen={["a"]} />);
      expect(screen.queryByText("Content A")).not.toBeInTheDocument();
      expect(screen.getByText("Content B")).toBeInTheDocument();
    });

    it("updates open panels when controlled openIds change", async () => {
      const { rerender } = render(<Accordion items={items} openIds={["a"]} />);
      expect(screen.getByText("Content A")).toBeInTheDocument();

      rerender(<Accordion items={items} openIds={["b"]} />);
      expect(screen.getByRole("button", { name: "Section A" })).toHaveAttribute(
        "aria-expanded",
        "false"
      );
      expect(screen.getByRole("button", { name: "Section B" })).toHaveAttribute(
        "aria-expanded",
        "true"
      );
      expect(screen.getByText("Content B")).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByText("Content A")).not.toBeInTheDocument());
    });

    it("calls onOpenChange without mutating open panels in controlled single and multiple modes", async () => {
      const user = userEvent.setup();
      const onOpenChange = vi.fn();
      const { rerender } = render(
        <Accordion items={items} openIds={["a"]} onOpenChange={onOpenChange} />
      );

      await user.click(screen.getByRole("button", { name: "Section B" }));
      expect(onOpenChange).toHaveBeenLastCalledWith(["b"]);
      expect(screen.getByText("Content A")).toBeInTheDocument();
      expect(screen.queryByText("Content B")).not.toBeInTheDocument();

      rerender(<Accordion items={items} openIds={["a"]} multiple onOpenChange={onOpenChange} />);
      await user.click(screen.getByRole("button", { name: "Section B" }));
      expect(onOpenChange).toHaveBeenLastCalledWith(["a", "b"]);
      expect(screen.getByText("Content A")).toBeInTheDocument();
      expect(screen.queryByText("Content B")).not.toBeInTheDocument();
    });

    it("calls onOpenChange in uncontrolled mode when toggling", async () => {
      const user = userEvent.setup();
      const onOpenChange = vi.fn();
      render(<Accordion items={items} onOpenChange={onOpenChange} />);

      await user.click(screen.getByRole("button", { name: "Section A" }));
      expect(onOpenChange).toHaveBeenLastCalledWith(["a"]);
      expect(screen.getByText("Content A")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Section A" }));
      expect(onOpenChange).toHaveBeenLastCalledWith([]);
      expect(screen.queryByText("Content A")).not.toBeInTheDocument();
    });
  });
});
