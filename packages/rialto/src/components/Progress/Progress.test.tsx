/**
 * Unit tests for the Progress and Spinner components.
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { axe } from "vitest-axe";
import { Progress, Spinner } from "./Progress";

describe("Progress", () => {
  it("renders a progressbar role", () => {
    render(<Progress value={50} label="Uploading" />);
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
  });

  it("sets aria-valuenow for determinate progress", () => {
    render(<Progress value={65} label="Loading" />);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "65");
  });

  it("sets aria-valuemin=0 and aria-valuemax=100", () => {
    render(<Progress value={50} label="Loading" />);
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "100");
  });

  it("does not set aria-valuenow for indeterminate", () => {
    render(<Progress label="Loading" />);
    expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
  });

  it("renders label text", () => {
    render(<Progress value={40} label="Uploading files" />);
    expect(screen.getByText("Uploading files")).toBeInTheDocument();
  });

  it("renders percentage value when showValue is true", () => {
    render(<Progress value={75} label="Progress" showValue />);
    expect(screen.getByText("75%")).toBeInTheDocument();
  });

  it("does not render percentage when showValue is false (default)", () => {
    render(<Progress value={75} label="Progress" />);
    expect(screen.queryByText("75%")).not.toBeInTheDocument();
  });

  it("clamps value above 100 to 100", () => {
    render(<Progress value={150} label="Overflow" showValue />);
    expect(screen.getByText("100%")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
  });

  it("clamps value below 0 to 0", () => {
    render(<Progress value={-10} label="Underflow" showValue />);
    expect(screen.getByText("0%")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
  });

  it("aria-label defaults to label text", () => {
    render(<Progress value={50} label="My Task" />);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-label", "My Task");
  });

  it("aria-label can be overridden via aria-label prop", () => {
    render(<Progress value={50} label="Display Label" aria-label="Custom Aria Label" />);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-label", "Custom Aria Label");
  });

  it("renders without label (unlabeled progressbar)", () => {
    render(<Progress value={50} />);
    const bar = screen.getByRole("progressbar");
    expect(bar).toBeInTheDocument();
    expect(bar).toHaveAttribute("aria-valuenow", "50");
  });

  it("does not render label row when no label or showValue", () => {
    render(<Progress value={50} />);
    // No label text or percent visible
    expect(screen.queryByText("50%")).not.toBeInTheDocument();
  });

  it("supports size=sm", () => {
    render(<Progress value={50} label="Small" size="sm" />);
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
  });

  it("supports size=lg", () => {
    render(<Progress value={50} label="Large" size="lg" />);
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
  });

  it("renders value=0 correctly", () => {
    render(<Progress value={0} label="Starting" showValue />);
    expect(screen.getByText("0%")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
  });

  it("renders value=100 correctly", () => {
    render(<Progress value={100} label="Complete" showValue />);
    expect(screen.getByText("100%")).toBeInTheDocument();
  });
});

describe("Spinner", () => {
  it("renders with status role", () => {
    render(<Spinner />);
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("has default aria-label 'Loading'", () => {
    render(<Spinner />);
    expect(screen.getByRole("status")).toHaveAttribute("aria-label", "Loading");
  });

  it("accepts custom label", () => {
    render(<Spinner label="Processing..." />);
    expect(screen.getByRole("status")).toHaveAttribute("aria-label", "Processing...");
  });

  it("shows the label prop as visible text and hides the default name", () => {
    const { rerender } = render(<Spinner />);
    expect(screen.queryByText("Loading")).not.toBeInTheDocument();

    rerender(<Spinner label="Loading data..." />);
    expect(screen.getByText("Loading data...")).toBeVisible();
    expect(screen.getByRole("status", { name: "Loading data..." })).toBeInTheDocument();
  });

  it("supports size=sm", () => {
    render(<Spinner size="sm" />);
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("supports size=lg", () => {
    render(<Spinner size="lg" />);
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("supports size=md explicitly", () => {
    render(<Spinner size="md" />);
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("has aria-live=polite", () => {
    render(<Spinner />);
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");
  });

  it("forwards custom className", () => {
    render(<Spinner className="my-spinner" />);
    expect(screen.getByRole("status")).toHaveClass("my-spinner");
  });

  it("forwards ref to the wrapper div", () => {
    const ref = { current: null as HTMLDivElement | null };
    render(<Spinner ref={ref} />);
    expect(ref.current).toBeInstanceOf(HTMLDivElement);
  });

  it("renders an SVG inside the spinner", () => {
    const { container } = render(<Spinner />);
    expect(container.querySelector("svg")).toBeInTheDocument();
  });

  it("gives each Spinner instance a unique SVG gradient ID and matching stroke reference", () => {
    const { container } = render(
      <>
        <Spinner />
        <Spinner />
      </>
    );
    const gradients = Array.from(container.querySelectorAll("linearGradient"));
    expect(gradients).toHaveLength(2);
    const ids = gradients.map((g) => g.getAttribute("id"));
    expect(ids[0]).toBeTruthy();
    expect(ids[1]).toBeTruthy();
    expect(ids[0]).not.toBe(ids[1]);

    const svgs = Array.from(container.querySelectorAll("svg"));
    svgs.forEach((svg, index) => {
      const tracePath = svg.querySelectorAll("circle")[2];
      expect(tracePath?.getAttribute("stroke")).toBe(`url(#${ids[index]})`);
    });
  });
});

describe("Progress — additional coverage", () => {
  it("forwards custom className", () => {
    const { container } = render(<Progress value={50} className="my-progress" />);
    expect(container.firstElementChild?.className).toMatch(/my-progress/);
  });

  it("forwards ref to the wrapper div", () => {
    const ref = { current: null as HTMLDivElement | null };
    render(<Progress value={50} ref={ref} />);
    expect(ref.current).toBeInstanceOf(HTMLDivElement);
  });

  it("does not show percentage when showValue=true but value is undefined (indeterminate)", () => {
    const { container } = render(<Progress label="Loading" showValue />);
    // showValue without a value — label row renders but no percentage span
    expect(container.querySelector("[class*='value']")).not.toBeInTheDocument();
  });

  it("applies trackSm class when size=sm", () => {
    const { container } = render(<Progress value={50} size="sm" />);
    expect(container.querySelector("[class*='trackSm']")).toBeInTheDocument();
  });

  it("applies trackLg class when size=lg", () => {
    const { container } = render(<Progress value={50} size="lg" />);
    expect(container.querySelector("[class*='trackLg']")).toBeInTheDocument();
  });

  it("renders indeterminate div when value is undefined", () => {
    const { container } = render(<Progress />);
    expect(container.querySelector("[class*='indeterminate']")).toBeInTheDocument();
  });

  it("renders fill div when value is defined (determinate)", () => {
    const { container } = render(<Progress value={60} />);
    expect(container.querySelector("[class*='fill']")).toBeInTheDocument();
  });
});

describe("Progress — announce live region", () => {
  it("stays silent by default without rendering a status region", () => {
    render(<Progress value={50} label="Uploading menu" />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("announces determinate percentage changes when announce is true", () => {
    const { rerender } = render(<Progress value={50} label="Uploading menu" announce />);
    const live = screen.getByRole("status");
    expect(live).toHaveAttribute("aria-live", "polite");
    expect(live).toHaveAttribute("aria-atomic", "true");
    expect(live).toHaveTextContent("Uploading menu: 50%");

    rerender(<Progress value={75} label="Uploading menu" announce />);
    expect(live).toHaveTextContent("Uploading menu: 75%");

    rerender(<Progress value={75} label="Uploading menu" aria-label="Upload" announce />);
    expect(live).toHaveTextContent("Upload: 75%");

    rerender(<Progress value={75} announce />);
    expect(live).toHaveTextContent("75%");
  });

  it("mounts an empty status region when indeterminate and announces when determinate arrives", () => {
    const { rerender } = render(<Progress label="Uploading menu" announce />);
    const live = screen.getByRole("status");
    expect(live).toHaveTextContent("");

    rerender(<Progress value={40} label="Uploading menu" announce />);
    expect(live).toHaveTextContent("Uploading menu: 40%");
  });

  it("treats non-finite values as indeterminate instead of rendering NaN%", () => {
    render(<Progress value={Number.NaN} label="Uploading" showValue announce />);
    expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("passes axe with showValue and announce enabled", async () => {
    const { container } = render(<Progress value={65} label="Uploading menu" showValue announce />);
    expect(
      await axe(container, { rules: { "color-contrast": { enabled: false } } })
    ).toHaveNoViolations();
  });
});
