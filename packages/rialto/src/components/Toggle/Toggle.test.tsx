import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { Toggle } from "./Toggle";

describe("Toggle", () => {
  describe("controlled mode", () => {
    it("renders checked state from checked prop", () => {
      render(<Toggle label="Test" checked={true} />);
      const input = screen.getByRole("switch");
      expect(input).toBeChecked();
    });

    it("renders unchecked state from checked prop", () => {
      render(<Toggle label="Test" checked={false} />);
      const input = screen.getByRole("switch");
      expect(input).not.toBeChecked();
    });

    it("calls onCheckedChange when toggled", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<Toggle label="Test" checked={false} onCheckedChange={onChange} />);

      await user.click(screen.getByRole("switch"));
      expect(onChange).toHaveBeenCalledWith(true);
    });
  });

  describe("uncontrolled mode", () => {
    it("respects defaultChecked prop", () => {
      render(<Toggle label="Test" defaultChecked={true} />);
      const input = screen.getByRole("switch");
      expect(input).toBeChecked();
    });

    it("defaults to unchecked without defaultChecked", () => {
      render(<Toggle label="Test" />);
      const input = screen.getByRole("switch");
      expect(input).not.toBeChecked();
    });

    it("toggles state on click without checked prop", async () => {
      const user = userEvent.setup();
      render(<Toggle label="Test" />);
      const input = screen.getByRole("switch");

      expect(input).not.toBeChecked();
      await user.click(input);
      expect(input).toBeChecked();
    });

    it("calls onCheckedChange in uncontrolled mode", async () => {
      const user = userEvent.setup();
      const onChange = vi.fn();
      render(<Toggle label="Test" defaultChecked={false} onCheckedChange={onChange} />);

      await user.click(screen.getByRole("switch"));
      expect(onChange).toHaveBeenCalledWith(true);
    });

    it('renders track data-checked="true" and aria-checked="true" when defaultChecked is true', () => {
      const { container } = render(<Toggle label="Test" defaultChecked={true} />);
      expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true");
      expect(container.querySelector("[data-checked]")).toHaveAttribute("data-checked", "true");
    });

    it("updates visual track data-checked and aria-checked when clicked in uncontrolled mode", async () => {
      const user = userEvent.setup();
      const { container } = render(<Toggle label="Test" />);
      const input = screen.getByRole("switch");
      const track = container.querySelector("[data-checked]");

      expect(input).toHaveAttribute("aria-checked", "false");
      expect(track).toHaveAttribute("data-checked", "false");

      await user.click(input);
      expect(input).toHaveAttribute("aria-checked", "true");
      expect(track).toHaveAttribute("data-checked", "true");

      await user.click(input);
      expect(input).toHaveAttribute("aria-checked", "false");
      expect(track).toHaveAttribute("data-checked", "false");
    });

    it("invokes both onCheckedChange and native onChange when both are provided", async () => {
      const user = userEvent.setup();
      const onCheckedChange = vi.fn();
      const onChange = vi.fn();
      render(<Toggle label="Test" onCheckedChange={onCheckedChange} onChange={onChange} />);

      await user.click(screen.getByRole("switch"));
      expect(onCheckedChange).toHaveBeenCalledWith(true);
      expect(onChange).toHaveBeenCalledTimes(1);
    });
  });

  describe("accessibility", () => {
    it("renders with role switch", () => {
      render(<Toggle label="Test" />);
      expect(screen.getByRole("switch")).toBeInTheDocument();
    });

    it("associates label with input", () => {
      render(<Toggle label="Dark mode" />);
      expect(screen.getByRole("switch")).toHaveAccessibleName("Dark mode");
    });

    it("supports disabled state", () => {
      render(<Toggle label="Test" disabled />);
      expect(screen.getByRole("switch")).toBeDisabled();
    });
  });

  describe("ref forwarding", () => {
    it("forwards ref to the input element", () => {
      const ref = { current: null as HTMLInputElement | null };
      render(<Toggle label="Ref test" ref={ref} />);
      expect(ref.current).toBeInstanceOf(HTMLInputElement);
    });
  });

  describe("className passthrough", () => {
    it("applies custom className to the wrapper div", () => {
      const { container } = render(<Toggle label="Test" className="my-toggle" />);
      expect(container.querySelector(".my-toggle")).toBeInTheDocument();
    });
  });

  describe("disabledReason", () => {
    it("renders a lock icon when disabled and disabledReason is provided", () => {
      const { container } = render(
        <Toggle label="Test" disabled disabledReason="Not available in your plan" />
      );
      // Lock icon from lucide-react renders as svg
      expect(container.querySelector("svg")).toBeInTheDocument();
    });

    it("does not render a lock icon when not disabled", () => {
      const { container } = render(
        <Toggle label="Test" disabledReason="Not available in your plan" />
      );
      // No lock shown when disabled is not set
      expect(container.querySelector('[class*="lockIcon"]')).not.toBeInTheDocument();
    });
  });

  describe("no label", () => {
    it("renders without a label element when label is omitted", () => {
      render(<Toggle checked={false} onCheckedChange={() => {}} />);
      // Should still have the switch input
      expect(screen.getByRole("switch")).toBeInTheDocument();
    });
  });

  it("does not emit 'undefined' in wrapper className", () => {
    const { container } = render(<Toggle label="Dark mode" />);
    expect(container.firstElementChild?.className).not.toMatch(/undefined/);
  });

  describe("hint, error, and aria-describedby", () => {
    it("renders hint and wires aria-describedby to the hint element", () => {
      render(<Toggle label="Online booking" hint="Guests can book tables directly" />);
      const toggle = screen.getByRole("switch", { name: "Online booking" });
      const hintId = toggle.getAttribute("aria-describedby");
      expect(hintId).toBeTruthy();
      expect(document.getElementById(hintId as string)).toHaveTextContent(
        "Guests can book tables directly"
      );
    });

    it("sets aria-invalid, alert role, aria-describedby, and error class when error is true", () => {
      const { container } = render(
        <Toggle label="Online booking" error hint="Could not save setting" />
      );
      const toggle = screen.getByRole("switch", { name: "Online booking" });
      expect(toggle).toHaveAttribute("aria-invalid", "true");
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("Could not save setting");
      expect(toggle).toHaveAttribute("aria-describedby", alert.id);
      expect(container.firstElementChild?.className).toMatch(/error/);
    });

    it("merges external aria-describedby with the generated hint id", () => {
      render(
        <div>
          <span id="ext-note">External note</span>
          <Toggle label="Online booking" hint="Helper" aria-describedby="ext-note" />
        </div>
      );
      const toggle = screen.getByRole("switch", { name: "Online booking" });
      const ids = (toggle.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
      expect(ids).toContain("ext-note");
      const hintId = ids.find((id) => id !== "ext-note");
      expect(hintId).toBeTruthy();
      expect(document.getElementById(hintId as string)).toHaveTextContent("Helper");
    });

    it("applies error class and keeps aria-invalid when external aria-invalid is true", () => {
      const { container } = render(<Toggle label="Online booking" aria-invalid={true} />);
      const toggle = screen.getByRole("switch", { name: "Online booking" });
      expect(toggle).toHaveAttribute("aria-invalid", "true");
      expect(container.firstElementChild?.className).toMatch(/error/);
    });

    it("passes axe with error and hint", async () => {
      const { container } = render(
        <Toggle label="Online booking" error hint="Could not save setting" />
      );
      expect(
        await axe(container, { rules: { "color-contrast": { enabled: false } } })
      ).toHaveNoViolations();
    });
  });
});
