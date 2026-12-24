import { render, screen } from "@testing-library/react";
import { axe } from "vitest-axe";
import { Stat } from "./Stat";

describe("Stat", () => {
  describe("rendering", () => {
    it("renders the label", () => {
      render(<Stat label="Lap Time" value="1:25.410" />);
      expect(screen.getByText("Lap Time")).toBeInTheDocument();
    });

    it("renders the value", () => {
      render(<Stat label="Lap Time" value="1:25.410" />);
      expect(screen.getByText("1:25.410")).toBeInTheDocument();
    });

    it("renders ReactNode value", () => {
      render(<Stat label="Status" value={<strong>Active</strong>} />);
      expect(screen.getByText("Active")).toBeInTheDocument();
    });

    it("renders delta text when provided", () => {
      render(<Stat label="Lap Time" value="1:25.410" delta="-0.342" />);
      expect(screen.getByText("-0.342")).toBeInTheDocument();
    });

    it("does not render delta when absent", () => {
      render(<Stat label="Lap Time" value="1:25.410" />);
      expect(screen.queryByText(/-/)).not.toBeInTheDocument();
    });
  });

  describe("trend", () => {
    it("applies trendUp class when trend=up", () => {
      const { container } = render(<Stat label="Speed" value="320" delta="+10" trend="up" />);
      // The delta span has the trend class
      const delta = container.querySelector("[class*='delta']");
      expect(delta?.className).toMatch(/trendUp/);
    });

    it("applies trendDown class when trend=down", () => {
      const { container } = render(
        <Stat label="Lap Time" value="1:25" delta="-0.3" trend="down" />
      );
      const delta = container.querySelector("[class*='delta']");
      expect(delta?.className).toMatch(/trendDown/);
    });

    it("applies trendNeutral class when trend=neutral (default)", () => {
      const { container } = render(<Stat label="Points" value="400" delta="0" trend="neutral" />);
      const delta = container.querySelector("[class*='delta']");
      expect(delta?.className).toMatch(/trendNeutral/);
    });

    it("renders trend arrow svg for up trend", () => {
      const { container } = render(<Stat label="Speed" value="320" delta="+10" trend="up" />);
      expect(container.querySelector("svg")).toBeInTheDocument();
    });

    it("renders trend arrow svg for down trend", () => {
      const { container } = render(
        <Stat label="Lap Time" value="1:25" delta="-0.3" trend="down" />
      );
      expect(container.querySelector("svg")).toBeInTheDocument();
    });

    it("does not render trend arrow for neutral trend", () => {
      const { container } = render(<Stat label="Points" value="400" delta="0" trend="neutral" />);
      expect(container.querySelector("svg")).not.toBeInTheDocument();
    });
  });

  describe("size", () => {
    it("does not apply size-specific class for md (default)", () => {
      const { container } = render(<Stat label="L" value="V" size="md" />);
      expect(container.firstElementChild?.className).not.toMatch(/\bsm\b/);
      expect(container.firstElementChild?.className).not.toMatch(/\blg\b/);
    });

    it("applies sm class when size=sm", () => {
      const { container } = render(<Stat label="L" value="V" size="sm" />);
      expect(container.firstElementChild?.className).toMatch(/sm/);
    });

    it("applies lg class when size=lg", () => {
      const { container } = render(<Stat label="L" value="V" size="lg" />);
      expect(container.firstElementChild?.className).toMatch(/lg/);
    });
  });

  describe("aria", () => {
    it("has role=group with aria-label equal to label", () => {
      render(<Stat label="Lap Time" value="1:25.410" />);
      expect(screen.getByRole("group", { name: "Lap Time" })).toBeInTheDocument();
    });
  });

  describe("className and ref", () => {
    it("forwards custom className", () => {
      const { container } = render(<Stat label="L" value="V" className="my-stat" />);
      expect(container.firstElementChild?.className).toMatch(/my-stat/);
    });

    it("forwards ref to the div element", () => {
      const ref = { current: null as HTMLDivElement | null };
      render(<Stat label="L" value="V" ref={ref} />);
      expect(ref.current).toBeInstanceOf(HTMLDivElement);
    });
  });

  describe("additional coverage", () => {
    it("applies stat base CSS class", () => {
      const { container } = render(<Stat label="L" value="V" />);
      expect(container.firstElementChild?.className).toMatch(/stat/);
    });

    it("forwards HTML attributes like data-testid", () => {
      render(<Stat label="L" value="V" data-testid="my-stat" />);
      expect(screen.getByTestId("my-stat")).toBeInTheDocument();
    });

    it("does not render delta span when delta is absent", () => {
      const { container } = render(<Stat label="L" value="V" />);
      expect(container.querySelector("[class*='delta']")).not.toBeInTheDocument();
    });

    it("renders delta without trend arrow when trend=neutral and delta provided", () => {
      const { container } = render(<Stat label="L" value="V" delta="0" />);
      // delta renders but no svg arrow
      expect(screen.getByText("0")).toBeInTheDocument();
      expect(container.querySelector("svg")).not.toBeInTheDocument();
    });

    it("value span is in the document", () => {
      render(<Stat label="Speed" value="320 km/h" />);
      expect(screen.getByText("320 km/h")).toBeInTheDocument();
    });

    it("trend=up renders upward path in svg", () => {
      const { container } = render(<Stat label="L" value="V" delta="+5" trend="up" />);
      const path = container.querySelector("path");
      expect(path?.getAttribute("d")).toMatch(/M6 10V2/);
    });

    it("trend=down renders downward path in svg", () => {
      const { container } = render(<Stat label="L" value="V" delta="-5" trend="down" />);
      const path = container.querySelector("path");
      expect(path?.getAttribute("d")).toMatch(/M6 2v8/);
    });
  });

  describe("announce", () => {
    it("stays silent by default without aria-live or aria-atomic", () => {
      render(<Stat label="Covers tonight" value="42" />);
      const group = screen.getByRole("group", { name: "Covers tonight" });
      expect(group).not.toHaveAttribute("aria-live");
      expect(group).not.toHaveAttribute("aria-atomic");
    });

    it("sets polite atomic live region attributes when announce is true and updates on rerender", () => {
      const { rerender } = render(
        <Stat label="Covers tonight" value="42" delta="+4" trend="up" announce />
      );
      const group = screen.getByRole("group", { name: "Covers tonight" });
      expect(group).toHaveAttribute("aria-live", "polite");
      expect(group).toHaveAttribute("aria-atomic", "true");
      expect(group).toHaveTextContent("42");

      rerender(<Stat label="Covers tonight" value="46" delta="+8" trend="up" announce />);
      expect(group).toHaveTextContent("46");
      expect(group).toHaveTextContent("+8");
    });

    it("allows callers to override aria-live via props", () => {
      render(<Stat label="Covers tonight" value="42" announce aria-live="assertive" />);
      expect(screen.getByRole("group", { name: "Covers tonight" })).toHaveAttribute(
        "aria-live",
        "assertive"
      );
    });

    it("passes axe with announce enabled", async () => {
      const { container } = render(
        <Stat label="Covers tonight" value="42" delta="+4" trend="up" announce />
      );
      expect(
        await axe(container, { rules: { "color-contrast": { enabled: false } } })
      ).toHaveNoViolations();
    });
  });
});
