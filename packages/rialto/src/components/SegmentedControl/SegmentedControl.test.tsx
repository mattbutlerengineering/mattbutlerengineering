import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { SegmentedControl, type Segment } from "./SegmentedControl";

const segments: Segment[] = [
  { id: "day", label: "Day" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
];

const withDisabled: Segment[] = [
  { id: "a", label: "Alpha" },
  { id: "b", label: "Beta", disabled: true },
  { id: "c", label: "Gamma" },
];

describe("SegmentedControl", () => {
  describe("rendering", () => {
    it("renders a radiogroup", () => {
      render(<SegmentedControl segments={segments} value="day" onChange={vi.fn()} />);
      expect(screen.getByRole("radiogroup")).toBeInTheDocument();
    });

    it("renders all segments as radio buttons", () => {
      render(<SegmentedControl segments={segments} value="day" onChange={vi.fn()} />);
      const radios = screen.getAllByRole("radio");
      expect(radios).toHaveLength(3);
    });

    it("marks the active segment as checked", () => {
      render(<SegmentedControl segments={segments} value="week" onChange={vi.fn()} />);
      expect(screen.getByRole("radio", { name: "Week" })).toHaveAttribute("aria-checked", "true");
    });

    it("marks inactive segments as not checked", () => {
      render(<SegmentedControl segments={segments} value="week" onChange={vi.fn()} />);
      expect(screen.getByRole("radio", { name: "Day" })).toHaveAttribute("aria-checked", "false");
      expect(screen.getByRole("radio", { name: "Month" })).toHaveAttribute("aria-checked", "false");
    });

    it("marks disabled segment with aria-disabled", () => {
      render(<SegmentedControl segments={withDisabled} value="a" onChange={vi.fn()} />);
      expect(screen.getByRole("radio", { name: "Beta" })).toHaveAttribute("aria-disabled", "true");
    });
  });

  describe("controlled selection", () => {
    it("calls onChange with segment id on click", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<SegmentedControl segments={segments} value="day" onChange={onChange} />);
      await user.click(screen.getByRole("radio", { name: "Week" }));
      expect(onChange).toHaveBeenCalledWith("week");
    });

    it("does not call onChange on disabled segment click", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<SegmentedControl segments={withDisabled} value="a" onChange={onChange} />);
      await user.click(screen.getByRole("radio", { name: "Beta" }));
      expect(onChange).not.toHaveBeenCalledWith("b");
    });
  });

  describe("keyboard navigation", () => {
    it("moves selection right on ArrowRight", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<SegmentedControl segments={segments} value="day" onChange={onChange} />);
      screen.getByRole("radio", { name: "Day" }).focus();
      await user.keyboard("{ArrowRight}");
      expect(onChange).toHaveBeenCalledWith("week");
    });

    it("moves selection left on ArrowLeft", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<SegmentedControl segments={segments} value="week" onChange={onChange} />);
      screen.getByRole("radiogroup").focus();
      await user.keyboard("{ArrowLeft}");
      expect(onChange).toHaveBeenCalledWith("day");
    });

    it("wraps from last to first on ArrowRight", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<SegmentedControl segments={segments} value="month" onChange={onChange} />);
      screen.getByRole("radiogroup").focus();
      await user.keyboard("{ArrowRight}");
      expect(onChange).toHaveBeenCalledWith("day");
    });

    it("jumps to first on Home", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<SegmentedControl segments={segments} value="month" onChange={onChange} />);
      screen.getByRole("radiogroup").focus();
      await user.keyboard("{Home}");
      expect(onChange).toHaveBeenCalledWith("day");
    });

    it("jumps to last on End", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<SegmentedControl segments={segments} value="day" onChange={onChange} />);
      screen.getByRole("radiogroup").focus();
      await user.keyboard("{End}");
      expect(onChange).toHaveBeenCalledWith("month");
    });
  });

  describe("sizes", () => {
    it("renders md size by default", () => {
      const { container } = render(
        <SegmentedControl segments={segments} value="day" onChange={vi.fn()} />
      );
      expect(container.firstChild).toBeInTheDocument();
    });

    it("renders sm size when specified", () => {
      const { container } = render(
        <SegmentedControl segments={segments} value="day" onChange={vi.fn()} size="sm" />
      );
      expect(container.firstChild).toBeInTheDocument();
    });
  });

  describe("wrap", () => {
    it("does not wrap by default", () => {
      const { container } = render(
        <SegmentedControl segments={segments} value="day" onChange={vi.fn()} />
      );
      expect(container.firstElementChild?.className).not.toMatch(/wrap/);
    });

    it("marks the control as wrapping when wrap is set", () => {
      const { container } = render(
        <SegmentedControl segments={segments} value="day" onChange={vi.fn()} wrap />
      );
      expect(container.firstElementChild?.className).toMatch(/wrap/);
    });

    it("keeps radiogroup keyboard selection when wrap is set", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<SegmentedControl segments={segments} value="day" onChange={onChange} wrap />);
      screen.getByRole("radio", { name: "Day" }).focus();
      await user.keyboard("{ArrowRight}");
      expect(onChange).toHaveBeenCalledWith("week");
    });
  });

  describe("ref forwarding", () => {
    it("forwards ref to the wrapper div", () => {
      const ref = { current: null as HTMLDivElement | null };
      render(<SegmentedControl ref={ref} segments={segments} value="day" onChange={vi.fn()} />);
      expect(ref.current).toBeInstanceOf(HTMLDivElement);
    });
  });

  describe("accessibility", () => {
    it("has no a11y violations", async () => {
      const { container } = render(
        <SegmentedControl segments={segments} value="day" onChange={() => {}} />
      );
      expect(
        await axe(container, { rules: { "color-contrast": { enabled: false } } })
      ).toHaveNoViolations();
    });
  });

  describe("accessible name (#4331)", () => {
    it("routes a caller's aria-label to the radiogroup, not the wrapper", () => {
      render(
        <SegmentedControl
          segments={segments}
          value="day"
          onChange={vi.fn()}
          aria-label="View mode"
        />
      );
      expect(screen.getByRole("radiogroup", { name: "View mode" })).toBeInTheDocument();
    });

    it("routes a caller's aria-labelledby to the radiogroup", () => {
      render(
        <>
          <span id="sc-label">Calendar range</span>
          <SegmentedControl
            segments={segments}
            value="day"
            onChange={vi.fn()}
            aria-labelledby="sc-label"
          />
        </>
      );
      expect(screen.getByRole("radiogroup", { name: "Calendar range" })).toBeInTheDocument();
    });

    it("leaves the wrapper unlabelled so the name is not announced twice", () => {
      const { container } = render(
        <SegmentedControl
          segments={segments}
          value="day"
          onChange={vi.fn()}
          aria-label="View mode"
        />
      );
      expect(container.firstElementChild).not.toHaveAttribute("aria-label");
    });

    it("still lands non-label props on the wrapper", () => {
      const { container } = render(
        <SegmentedControl
          segments={segments}
          value="day"
          onChange={vi.fn()}
          id="range-picker"
          data-testid="range"
          aria-label="View mode"
        />
      );
      const wrapper = container.firstElementChild;
      expect(wrapper).toHaveAttribute("id", "range-picker");
      expect(wrapper).toHaveAttribute("data-testid", "range");
    });

    it("adds no aria-label attributes when the caller passes none", () => {
      render(<SegmentedControl segments={segments} value="day" onChange={vi.fn()} />);
      const group = screen.getByRole("radiogroup");
      expect(group).not.toHaveAttribute("aria-label");
      expect(group).not.toHaveAttribute("aria-labelledby");
    });
  });

  describe("segment accessible name (#10238)", () => {
    // A caller that shortens a label to fit a narrow control (hospitality's
    // Tonight's Service prints "6–9 PM" on a phone) still owes a screen reader
    // the full name.
    const compact: Segment[] = [
      { id: "all", label: "All" },
      { id: "dinner", label: "6–9 PM", ariaLabel: "Dinner (6–9 PM)" },
    ];

    it("names a segment by its ariaLabel while the visible text stays the label", () => {
      render(<SegmentedControl segments={compact} value="all" onChange={vi.fn()} />);
      const dinner = screen.getByRole("radio", { name: "Dinner (6–9 PM)" });
      expect(dinner).toHaveTextContent(/^6–9 PM$/);
    });

    it("leaves a segment without ariaLabel named by its label, with no aria-label attribute", () => {
      render(<SegmentedControl segments={compact} value="all" onChange={vi.fn()} />);
      expect(screen.getByRole("radio", { name: "All" })).not.toHaveAttribute("aria-label");
    });
  });

  it("does not emit 'undefined' in container className", () => {
    const { container } = render(
      <SegmentedControl segments={segments} value="day" onChange={() => {}} />
    );
    expect(container.firstElementChild?.className).not.toMatch(/undefined/);
  });

  describe("indicator pixel snapping (#8515)", () => {
    // getBoundingClientRect returns sub-pixel values whenever text layout
    // doesn't land on a whole device pixel. An un-rounded offset/width makes
    // the indicator's edge anti-alias differently run to run even when
    // nothing visually changed — the cause of rialto-web-e2e's flaky
    // `light / segmentedcontrol-default` snapshot.
    it("rounds the sliding indicator's offset and width to whole pixels", () => {
      const rect = (partial: Partial<DOMRect>): DOMRect => ({
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
        width: 0,
        height: 0,
        x: 0,
        y: 0,
        toJSON() {
          return this;
        },
        ...partial,
      });

      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
        this: HTMLElement
      ) {
        if (this.getAttribute("role") === "radiogroup") {
          return rect({ left: 10.2, right: 210.2, width: 200 });
        }
        if (this.getAttribute("role") === "radio" && this.textContent === "Week") {
          return rect({ left: 52.4, right: 103.9, width: 51.5 });
        }
        return rect({});
      });

      render(<SegmentedControl segments={segments} value="week" onChange={vi.fn()} />);

      const radiogroup = screen.getByRole("radiogroup");
      const indicatorEl = radiogroup.firstElementChild as HTMLElement;

      expect(indicatorEl.style.insetInlineStart).toBe("42px");
      expect(indicatorEl.style.width).toBe("52px");

      vi.restoreAllMocks();
    });
  });

  describe("a row wider than its track (#14801)", () => {
    // A 200px track over three 100px segments, laid out from the scroll position. As in the
    // stylesheet, the track cannot scroll until it is marked as overflowing.
    const layOut = (rtl = false) => {
      const position = new WeakMap<Element, number>();
      vi.spyOn(Element.prototype, "scrollLeft", "get").mockImplementation(function (this: Element) {
        return position.get(this) ?? 0;
      });
      vi.spyOn(Element.prototype, "scrollLeft", "set").mockImplementation(function (
        this: Element,
        next: number
      ) {
        if (this instanceof HTMLElement && this.dataset.overflowing === "true") {
          position.set(this, next);
        }
      });
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(200);
      vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(300);
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
        this: HTMLElement
      ) {
        if (this.getAttribute("role") !== "radio") return new DOMRect(0, 0, 200, 40);
        const index = ["Day", "Week", "Month"].indexOf(this.textContent ?? "");
        const scrolled = this.parentElement?.scrollLeft ?? 0;
        return new DOMRect((rtl ? 100 - index * 100 : index * 100) - scrolled, 0, 100, 40);
      });
    };
    const track = () => screen.getByRole("radiogroup");

    afterEach(() => vi.restoreAllMocks());

    it("opens with the selected segment in view", () => {
      layOut();
      render(<SegmentedControl segments={segments} value="month" onChange={vi.fn()} />);
      expect(track().scrollLeft).toBe(100);
    });

    it("follows a value set from outside, back to the start too", () => {
      layOut();
      const { rerender } = render(
        <SegmentedControl segments={segments} value="day" onChange={vi.fn()} />
      );
      rerender(<SegmentedControl segments={segments} value="month" onChange={vi.fn()} />);
      expect(track().scrollLeft).toBe(100);
      rerender(<SegmentedControl segments={segments} value="day" onChange={vi.fn()} />);
      expect(track().scrollLeft).toBe(0);
    });

    it("leaves the row alone when the selected segment is in view already", () => {
      layOut();
      render(<SegmentedControl segments={segments} value="week" onChange={vi.fn()} />);
      expect(track().scrollLeft).toBe(0);
    });

    it("keeps the indicator on the selected segment in a scrolled right-to-left row", () => {
      layOut(true);
      render(
        <div dir="rtl">
          <SegmentedControl segments={segments} value="month" onChange={vi.fn()} />
        </div>
      );
      expect(track().scrollLeft).toBe(-100);
      expect(track().firstElementChild).toHaveStyle({ insetInlineStart: "200px" });
    });
  });

  describe("a11y iteration 4", () => {
    it("keeps the group reachable by Tab when value matches no segment", () => {
      render(<SegmentedControl segments={segments} value="" onChange={vi.fn()} />);
      const tabbable = screen.getAllByRole("radio").filter((r) => r.tabIndex === 0);
      expect(tabbable).toHaveLength(1);
      expect(tabbable[0]).toHaveTextContent("Day");
    });

    it("ArrowLeft with no matching value selects the last segment", async () => {
      const onChange = vi.fn();
      render(<SegmentedControl segments={segments} value="" onChange={onChange} />);
      screen.getByRole("radio", { name: "Day" }).focus();
      await userEvent.keyboard("{ArrowLeft}");
      expect(onChange).toHaveBeenCalledWith("month");
    });

    it("ArrowRight with no matching value moves past the fallback tab stop", async () => {
      const onChange = vi.fn();
      render(<SegmentedControl segments={segments} value="" onChange={onChange} />);
      screen.getByRole("radio", { name: "Day" }).focus();
      await userEvent.keyboard("{ArrowRight}");
      expect(onChange).toHaveBeenCalledWith("week");
    });
  });
});
