import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SegmentedControlPage } from "./SegmentedControlPage";

vi.mock("../components/PropsTable", () => ({
  PropsTable: () => null,
}));

function section(name: string) {
  return screen.getByRole("heading", { name }).parentElement!;
}

describe("SegmentedControlPage usage example", () => {
  it("moves the lap analysis selection and swaps the view content", async () => {
    const user = userEvent.setup();
    render(<SegmentedControlPage />);

    expect(screen.getByText("Chart view content")).toBeInTheDocument();

    const data = screen.getByRole("radio", { name: "Data" });
    data.focus();
    await user.keyboard(" ");

    expect(data).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Data view content")).toBeInTheDocument();
    expect(screen.queryByText("Chart view content")).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Compare" }));

    expect(screen.getByRole("radio", { name: "Compare" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Compare view content")).toBeInTheDocument();
    expect(screen.queryByText("Data view content")).not.toBeInTheDocument();
  });
});

describe("SegmentedControlPage sizes and states", () => {
  it("selects Segment B or C in each Sizes control independently", async () => {
    const user = userEvent.setup();
    render(<SegmentedControlPage />);

    const groups = within(section("Sizes")).getAllByRole("radiogroup");
    expect(groups).toHaveLength(2);
    const [medium, small] = groups;

    expect(within(medium!).getByRole("radio", { name: "Segment A" })).toHaveAttribute(
      "aria-checked",
      "true"
    );
    expect(within(small!).getByRole("radio", { name: "Segment A" })).toHaveAttribute(
      "aria-checked",
      "true"
    );

    await user.click(within(medium!).getByRole("radio", { name: "Segment B" }));
    expect(within(medium!).getByRole("radio", { name: "Segment B" })).toHaveAttribute(
      "aria-checked",
      "true"
    );
    expect(within(medium!).getByRole("radio", { name: "Segment A" })).toHaveAttribute(
      "aria-checked",
      "false"
    );
    expect(within(small!).getByRole("radio", { name: "Segment A" })).toHaveAttribute(
      "aria-checked",
      "true"
    );

    await user.click(within(small!).getByRole("radio", { name: "Segment C" }));
    expect(within(small!).getByRole("radio", { name: "Segment C" })).toHaveAttribute(
      "aria-checked",
      "true"
    );
    expect(within(medium!).getByRole("radio", { name: "Segment B" })).toHaveAttribute(
      "aria-checked",
      "true"
    );
  });

  it("selects an enabled States segment on click and leaves Wet disabled", async () => {
    const user = userEvent.setup();
    render(<SegmentedControlPage />);

    const group = within(section("States")).getByRole("radiogroup");
    expect(within(group).getByRole("radio", { name: "Sport" })).toHaveAttribute(
      "aria-checked",
      "true"
    );

    await user.click(within(group).getByRole("radio", { name: "Race" }));
    expect(within(group).getByRole("radio", { name: "Race" })).toHaveAttribute(
      "aria-checked",
      "true"
    );

    await user.click(within(group).getByRole("radio", { name: "Comfort" }));
    expect(within(group).getByRole("radio", { name: "Comfort" })).toHaveAttribute(
      "aria-checked",
      "true"
    );

    await user.click(within(group).getByRole("radio", { name: "Wet" }));
    expect(within(group).getByRole("radio", { name: "Comfort" })).toHaveAttribute(
      "aria-checked",
      "true"
    );
    expect(within(group).getByRole("radio", { name: "Wet" })).toHaveAttribute(
      "aria-checked",
      "false"
    );
  });

  it("selects Race from Sport with ArrowRight then Space", async () => {
    const user = userEvent.setup();
    render(<SegmentedControlPage />);

    const group = within(section("States")).getByRole("radiogroup");
    within(group).getByRole("radio", { name: "Sport" }).focus();
    await user.keyboard("{ArrowRight}");
    await user.keyboard(" ");

    expect(within(group).getByRole("radio", { name: "Race" })).toHaveAttribute(
      "aria-checked",
      "true"
    );
    expect(within(group).getByRole("radio", { name: "Sport" })).toHaveAttribute(
      "aria-checked",
      "false"
    );
  });
});
