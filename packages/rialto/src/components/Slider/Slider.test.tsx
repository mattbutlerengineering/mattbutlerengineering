import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { Form } from "../Form/Form";
import { FormField } from "../FormField/FormField";
import { Slider } from "./Slider";

describe("Slider", () => {
  describe("rendering", () => {
    it("renders a range input", () => {
      render(<Slider aria-label="Volume" />);
      expect(screen.getByRole("slider")).toBeInTheDocument();
    });

    it("renders label text when label prop provided", () => {
      render(<Slider label="Volume" />);
      expect(screen.getByText("Volume")).toBeInTheDocument();
    });

    it("shows current value when showValue is true", () => {
      render(<Slider label="Volume" value={42} onChange={vi.fn()} showValue />);
      expect(screen.getByText("42")).toBeInTheDocument();
    });

    it("uses formatValue for displayed value", () => {
      render(
        <Slider
          label="Opacity"
          value={75}
          onChange={vi.fn()}
          showValue
          formatValue={(v) => `${v}%`}
        />
      );
      expect(screen.getByText("75%")).toBeInTheDocument();
    });

    it("renders disabled range input when disabled", () => {
      render(<Slider label="Brightness" disabled />);
      expect(screen.getByRole("slider")).toBeDisabled();
    });
  });

  describe("aria attributes", () => {
    it("sets aria-valuemin, aria-valuemax, aria-valuenow", () => {
      render(<Slider label="Volume" min={0} max={100} value={50} onChange={vi.fn()} />);
      const slider = screen.getByRole("slider");
      expect(slider).toHaveAttribute("aria-valuemin", "0");
      expect(slider).toHaveAttribute("aria-valuemax", "100");
      expect(slider).toHaveAttribute("aria-valuenow", "50");
    });

    it("uses aria-label prop for accessible label", () => {
      render(<Slider aria-label="Custom label" />);
      expect(screen.getByRole("slider")).toHaveAttribute("aria-label", "Custom label");
    });

    it("sets min/max/step on input", () => {
      render(<Slider label="Volume" min={0} max={200} step={10} value={100} onChange={() => {}} />);
      const slider = screen.getByRole("slider");
      expect(slider).toHaveAttribute("min", "0");
      expect(slider).toHaveAttribute("max", "200");
      expect(slider).toHaveAttribute("step", "10");
    });
  });

  describe("controlled value", () => {
    it("reflects controlled value in range input", () => {
      render(<Slider value={30} min={0} max={100} onChange={vi.fn()} aria-label="Slider" />);
      expect(screen.getByRole("slider")).toHaveValue("30");
    });

    it("calls onChange when value changes via keyboard", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<Slider label="Volume" value={50} min={0} max={100} step={1} onChange={onChange} />);
      const slider = screen.getByRole("slider");
      slider.focus();
      await user.keyboard("{ArrowRight}");
      expect(onChange).toHaveBeenCalledWith(51);
    });

    it("calls onChange with decremented value on ArrowLeft", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<Slider label="Volume" value={50} min={0} max={100} step={1} onChange={onChange} />);
      const slider = screen.getByRole("slider");
      slider.focus();
      await user.keyboard("{ArrowLeft}");
      expect(onChange).toHaveBeenCalledWith(49);
    });

    it("jumps to min on Home key", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<Slider label="Volume" value={50} min={0} max={100} onChange={onChange} />);
      screen.getByRole("slider").focus();
      await user.keyboard("{Home}");
      expect(onChange).toHaveBeenCalledWith(0);
    });

    it("jumps to max on End key", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<Slider label="Volume" value={50} min={0} max={100} onChange={onChange} />);
      screen.getByRole("slider").focus();
      await user.keyboard("{End}");
      expect(onChange).toHaveBeenCalledWith(100);
    });
  });

  describe("uncontrolled mode", () => {
    it("uses defaultValue as initial value", () => {
      render(<Slider defaultValue={25} min={0} max={100} aria-label="Slider" />);
      expect(screen.getByRole("slider")).toHaveValue("25");
    });

    it("falls back to min when no defaultValue provided", () => {
      render(<Slider min={10} max={100} aria-label="Slider" />);
      expect(screen.getByRole("slider")).toHaveValue("10");
    });
  });

  describe("step", () => {
    it("increments by step on ArrowRight", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<Slider label="Opacity" value={0} min={0} max={100} step={10} onChange={onChange} />);
      screen.getByRole("slider").focus();
      await user.keyboard("{ArrowRight}");
      expect(onChange).toHaveBeenCalledWith(10);
    });

    it("moves PageUp and PageDown by the same multiple of step", async () => {
      const user = userEvent.setup();
      render(
        <Slider
          aria-label="Ride height (mm)"
          min={30}
          max={80}
          step={2}
          defaultValue={50}
          showValue
          formatValue={(v) => `${v}mm`}
        />
      );
      const slider = screen.getByRole("slider");
      slider.focus();

      await user.keyboard("{PageUp}");
      expect(slider).toHaveValue("56");
      expect(screen.getByText("56mm")).toBeInTheDocument();

      await user.keyboard("{PageDown}");
      expect(slider).toHaveValue("50");
      expect(screen.getByText("50mm")).toBeInTheDocument();
    });

    it("returns to the minimum when PageDown undoes PageUp from Home", async () => {
      const user = userEvent.setup();
      render(<Slider aria-label="Ride height (mm)" min={30} max={80} step={2} defaultValue={50} />);
      const slider = screen.getByRole("slider");
      slider.focus();

      await user.keyboard("{Home}");
      expect(slider).toHaveValue("30");
      await user.keyboard("{PageUp}");
      expect(slider).toHaveValue("36");
      await user.keyboard("{PageDown}");
      expect(slider).toHaveValue("30");
    });

    it("keeps PageUp and PageDown symmetric when 10% of the range is a half step", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(
        <Slider aria-label="Offset" min={1} max={51} step={2} value={25} onChange={onChange} />
      );
      const slider = screen.getByRole("slider");
      slider.focus();

      await user.keyboard("{PageUp}");
      expect(onChange).toHaveBeenCalledWith(31);

      onChange.mockClear();
      slider.focus();
      await user.keyboard("{PageDown}");
      // Controlled value is still 25, so PageDown is the mirror of PageUp.
      expect(onChange).toHaveBeenCalledWith(19);
    });

    it("still moves one step on the arrow keys when a page step is larger", async () => {
      const user = userEvent.setup();
      render(<Slider aria-label="Ride height (mm)" min={30} max={80} step={2} defaultValue={50} />);
      const slider = screen.getByRole("slider");
      slider.focus();
      await user.keyboard("{ArrowRight}");
      expect(slider).toHaveValue("52");
      await user.keyboard("{ArrowLeft}");
      expect(slider).toHaveValue("50");
    });

    it("clamps a page step that would leave the range", async () => {
      const user = userEvent.setup();
      render(<Slider aria-label="Ride height (mm)" min={30} max={80} step={2} defaultValue={76} />);
      const slider = screen.getByRole("slider");
      slider.focus();
      await user.keyboard("{PageUp}");
      expect(slider).toHaveValue("80");
      await user.keyboard("{Home}{PageDown}");
      expect(slider).toHaveValue("30");
    });

    it("uses 10% of the range when that distance is already a multiple of step", async () => {
      const user = userEvent.setup();
      render(<Slider aria-label="Volume" min={0} max={100} step={5} defaultValue={50} />);
      const slider = screen.getByRole("slider");
      slider.focus();
      await user.keyboard("{PageUp}");
      expect(slider).toHaveValue("60");
      await user.keyboard("{PageDown}");
      expect(slider).toHaveValue("50");
    });

    it("moves at least one step when step is larger than 10% of the range", async () => {
      const user = userEvent.setup();
      render(<Slider aria-label="Coarse" min={0} max={100} step={40} defaultValue={40} />);
      const slider = screen.getByRole("slider");
      slider.focus();
      await user.keyboard("{PageUp}");
      expect(slider).toHaveValue("80");
      await user.keyboard("{PageDown}");
      expect(slider).toHaveValue("40");
    });
  });

  describe("ref forwarding", () => {
    it("forwards ref to the wrapper div", () => {
      const ref = { current: null as HTMLDivElement | null };
      render(<Slider ref={ref} aria-label="Slider" />);
      expect(ref.current).toBeInstanceOf(HTMLDivElement);
    });
  });

  describe("RTL and zero-width track", () => {
    it("mirrors pointer drag values in RTL", () => {
      const onChange = vi.fn();
      render(
        <div dir="rtl">
          <Slider label="Volume" min={0} max={100} value={50} onChange={onChange} />
        </div>
      );
      const trackArea = screen.getByRole("slider").parentElement as HTMLElement;
      trackArea.setPointerCapture = vi.fn();
      vi.spyOn(trackArea, "getBoundingClientRect").mockReturnValue({
        left: 0,
        width: 200,
        right: 200,
        top: 0,
        bottom: 32,
        height: 32,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });

      fireEvent.pointerDown(trackArea, { clientX: 40, pointerId: 1 });
      expect(onChange).toHaveBeenLastCalledWith(80);

      fireEvent.pointerDown(trackArea, { clientX: 160, pointerId: 1 });
      expect(onChange).toHaveBeenLastCalledWith(20);
    });

    it.each([1, 2])("ignores a pointer down from button %i (#14557)", (button) => {
      const onChange = vi.fn();
      render(<Slider label="Volume" min={0} max={100} value={50} onChange={onChange} />);
      const trackArea = screen.getByRole("slider").parentElement as HTMLElement;
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
        width: 200,
        left: 0,
        right: 200,
        top: 0,
        bottom: 32,
        height: 32,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });

      fireEvent.pointerDown(trackArea, { clientX: 40, pointerId: 1, button });
      expect(onChange).not.toHaveBeenCalled();
      vi.restoreAllMocks();
    });

    it("ignores pointer drag when track width is zero instead of emitting NaN", () => {
      const onChange = vi.fn();
      render(<Slider label="Volume" min={0} max={100} value={50} onChange={onChange} />);
      const trackArea = screen.getByRole("slider").parentElement as HTMLElement;
      trackArea.setPointerCapture = vi.fn();
      vi.spyOn(trackArea, "getBoundingClientRect").mockReturnValue({
        left: 0,
        width: 0,
        right: 0,
        top: 0,
        bottom: 32,
        height: 32,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });

      fireEvent.pointerDown(trackArea, { clientX: 50, pointerId: 1 });
      expect(onChange).toHaveBeenCalledWith(50);
    });

    it("mirrors ArrowLeft and ArrowRight in RTL while keeping ArrowUp and ArrowDown unchanged", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(
        <div dir="rtl">
          <Slider label="Volume" min={0} max={100} step={5} value={50} onChange={onChange} />
        </div>
      );
      const slider = screen.getByRole("slider");
      slider.focus();

      await user.keyboard("{ArrowLeft}");
      expect(onChange).toHaveBeenLastCalledWith(55);

      await user.keyboard("{ArrowRight}");
      expect(onChange).toHaveBeenLastCalledWith(45);

      await user.keyboard("{ArrowUp}");
      expect(onChange).toHaveBeenLastCalledWith(55);

      await user.keyboard("{ArrowDown}");
      expect(onChange).toHaveBeenLastCalledWith(45);
    });
  });

  describe("accessibility", () => {
    it("has no a11y violations", async () => {
      const { container } = render(
        <Slider label="Volume" value={50} onChange={() => {}} showValue />
      );
      expect(
        await axe(container, { rules: { "color-contrast": { enabled: false } } })
      ).toHaveNoViolations();
    });
  });

  it("does not emit 'undefined' in wrapper className", () => {
    const { container } = render(<Slider label="Volume" />);
    expect(container.firstElementChild?.className).not.toMatch(/undefined/);
  });

  describe("form field parity", () => {
    it("associates <label htmlFor> with id and forwards name", () => {
      render(<Slider id="cap" name="spendCap" label="Spend cap" />);
      const slider = screen.getByLabelText("Spend cap");
      expect(slider).toHaveAttribute("type", "range");
      expect(slider).toHaveAttribute("id", "cap");
      expect(slider).toHaveAttribute("name", "spendCap");
    });

    it("wires hint via aria-describedby", () => {
      render(<Slider label="Volume" hint="0 to 100%" />);
      const slider = screen.getByLabelText("Volume");
      const hintId = slider.getAttribute("aria-describedby");
      expect(hintId).toBeTruthy();
      expect(document.getElementById(hintId as string)).toHaveTextContent("0 to 100%");
    });

    it("sets aria-invalid, alert role, aria-describedby, and error class when error is true", () => {
      const { container } = render(<Slider label="Volume" error hint="Must be at least 10" />);
      const slider = screen.getByLabelText("Volume");
      expect(slider).toHaveAttribute("aria-invalid", "true");
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("Must be at least 10");
      expect(slider).toHaveAttribute("aria-describedby", alert.id);
      expect(container.firstElementChild?.className).toMatch(/error/);
    });

    it("renders required marker and sets required attribute", () => {
      render(<Slider label="Volume" required />);
      const slider = screen.getByRole("slider");
      expect(slider).toHaveAttribute("required");
      const marker = screen.getByText("*", { exact: false });
      expect(marker).toHaveAttribute("aria-hidden", "true");
    });

    it("renders optional marker only when showOptional is true and required is false", () => {
      const { rerender } = render(<Slider label="Volume" showOptional />);
      expect(screen.getByText("(optional)")).toBeInTheDocument();

      rerender(<Slider label="Volume" showOptional required />);
      expect(screen.queryByText("(optional)")).not.toBeInTheDocument();
      expect(screen.getByText("*", { exact: false })).toBeInTheDocument();
    });

    it("integrates with Form and FormField without duplicating role=alert", async () => {
      const user = userEvent.setup();
      const onValidSubmit = vi.fn();
      render(
        <Form onValidSubmit={onValidSubmit}>
          <FormField name="cap" validate={() => "Spend cap is required"}>
            <Slider label="Spend cap" />
          </FormField>
          <button type="submit">Save</button>
        </Form>
      );

      await user.click(screen.getByRole("button", { name: "Save" }));
      expect(onValidSubmit).not.toHaveBeenCalled();

      const slider = screen.getByLabelText("Spend cap");
      expect(slider).toHaveAttribute("aria-invalid", "true");
      const hintId = slider.getAttribute("aria-describedby");
      expect(hintId).toBeTruthy();
      const hintEl = document.getElementById(hintId as string);
      expect(hintEl).toHaveTextContent("Spend cap is required");
      expect(hintEl).not.toHaveAttribute("role", "alert");
      expect(screen.getAllByText("Spend cap is required")).toHaveLength(2);
    });

    it("passes axe with required, error, hint, and showValue", async () => {
      const { container } = render(
        <Slider label="Spend cap" required error hint="Must be at least 25" showValue />
      );
      expect(
        await axe(container, { rules: { "color-contrast": { enabled: false } } })
      ).toHaveNoViolations();
    });
  });

  describe("bounds, step, pointer lifecycle, and disabled guards", () => {
    it("clamps visual percent to [0%, 100%] for out-of-range values and falls back to 0% when max <= min", () => {
      const { container, rerender } = render(
        <Slider aria-label="Degenerate" min={50} max={50} value={50} onChange={vi.fn()} />
      );
      const getFill = () => container.querySelector('[style*="width"]') as HTMLElement;
      expect(getFill().style.width).toBe("0%");

      rerender(<Slider aria-label="Degenerate" min={0} max={100} value={150} onChange={vi.fn()} />);
      expect(getFill().style.width).toBe("100%");

      rerender(<Slider aria-label="Degenerate" min={0} max={100} value={-20} onChange={vi.fn()} />);
      expect(getFill().style.width).toBe("0%");

      rerender(
        <Slider aria-label="Degenerate" min={10} max={100} value={Number.NaN} onChange={vi.fn()} />
      );
      expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "10");
      expect(getFill().style.width).toBe("0%");
    });

    it("does not overshoot max when (max - min) is not a multiple of step", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(
        <Slider aria-label="Stepped" min={0} max={8} step={3} value={6} onChange={onChange} />
      );
      screen.getByRole("slider").focus();
      await user.keyboard("{End}");
      expect(onChange).toHaveBeenCalledWith(8);
    });

    it("guards non-positive step without emitting NaN", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(
        <Slider aria-label="Bad step" min={0} max={100} step={0} value={50} onChange={onChange} />
      );
      screen.getByRole("slider").focus();
      await user.keyboard("{End}");
      expect(onChange).toHaveBeenLastCalledWith(100);
      await user.keyboard("{ArrowRight}");
      expect(onChange).toHaveBeenLastCalledWith(50);
    });

    it("clears dragging state on pointerCancel and lostPointerCapture", () => {
      const { container } = render(
        <Slider aria-label="Touch drag" min={0} max={100} defaultValue={50} />
      );
      const trackArea = screen.getByRole("slider").parentElement as HTMLElement;
      trackArea.setPointerCapture = vi.fn();
      vi.spyOn(trackArea, "getBoundingClientRect").mockReturnValue({
        left: 0,
        width: 200,
        right: 200,
        top: 0,
        bottom: 32,
        height: 32,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });

      fireEvent.pointerDown(trackArea, { clientX: 100, pointerId: 1 });
      const knob = container.querySelector("[data-dragging]") as HTMLElement;
      expect(knob).toHaveAttribute("data-dragging", "true");

      fireEvent.pointerCancel(trackArea, { pointerId: 1 });
      expect(knob).not.toHaveAttribute("data-dragging");

      fireEvent.pointerDown(trackArea, { clientX: 100, pointerId: 2 });
      expect(knob).toHaveAttribute("data-dragging", "true");

      fireEvent.lostPointerCapture(trackArea, { pointerId: 2 });
      expect(knob).not.toHaveAttribute("data-dragging");
    });

    it("ignores keydown events when disabled", () => {
      const onChange = vi.fn();
      render(
        <Slider aria-label="Locked" min={0} max={100} value={50} disabled onChange={onChange} />
      );
      fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowRight" });
      expect(onChange).not.toHaveBeenCalled();
    });
  });
});
