import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Input } from "../Input/Input";
import { NumberInput } from "../NumberInput/NumberInput";
import { PinInput } from "../PinInput/PinInput";
import { Select } from "../Select/Select";
import { Slider } from "../Slider/Slider";
import { Toggle } from "../Toggle/Toggle";
import { DisabledTooltip } from "./DisabledTooltip";

describe("DisabledTooltip", () => {
  describe("when not disabled", () => {
    it("renders children directly", () => {
      render(
        <DisabledTooltip>
          <button type="button">Click me</button>
        </DisabledTooltip>
      );
      expect(screen.getByRole("button", { name: "Click me" })).toBeInTheDocument();
    });

    it("does not wrap in a tooltip when disabled=false", () => {
      render(
        <DisabledTooltip disabled={false} disabledReason="You cannot do that">
          <button type="button">Action</button>
        </DisabledTooltip>
      );
      // Children still renders
      expect(screen.getByRole("button", { name: "Action" })).toBeInTheDocument();
      expect(screen.queryByText("You cannot do that")).not.toBeInTheDocument();
    });
  });

  describe("when disabled without reason", () => {
    it("renders children directly without tooltip when no disabledReason", () => {
      render(
        <DisabledTooltip disabled>
          <button type="button">Action</button>
        </DisabledTooltip>
      );
      expect(screen.getByRole("button", { name: "Action" })).toBeInTheDocument();
    });
  });

  describe("when disabled with reason", () => {
    it("still renders children", () => {
      render(
        <DisabledTooltip disabled disabledReason="Insufficient permissions">
          <button type="button">Restricted</button>
        </DisabledTooltip>
      );
      expect(screen.getByRole("button", { name: "Restricted" })).toBeInTheDocument();
    });
  });

  describe("keyboard and screen reader access", () => {
    const reason = "Ask an admin";
    const tabStop = () =>
      screen.getAllByRole("group").find((group) => group.getAttribute("tabindex") === "0");

    it("puts a tab stop named by the control around a natively disabled one", async () => {
      const user = userEvent.setup();
      render(<Input label="Username" disabled disabledReason={reason} />);

      await user.tab();

      expect(tabStop()).toHaveFocus();
      expect(tabStop()).toHaveAccessibleName("Username");
      expect(tabStop()).toHaveAccessibleDescription(reason);
      expect(screen.getByRole("textbox")).toBeDisabled();
    });

    it("shows the tooltip when the tab stop takes focus", async () => {
      const user = userEvent.setup();
      render(<Input label="Username" disabled disabledReason={reason} />);

      await user.tab();

      expect(await screen.findByRole("tooltip")).toHaveTextContent(reason);
    });

    const locked = { disabled: true, disabledReason: reason };

    it.each([
      {
        name: "Covers",
        field: <NumberInput label="Covers" value={2} onChange={vi.fn()} {...locked} />,
      },
      { name: "Door code", field: <PinInput label="Door code" {...locked} /> },
      { name: "Volume", field: <Slider label="Volume" {...locked} /> },
      { name: "Waitlist", field: <Toggle label="Waitlist" {...locked} /> },
    ])("names the $name tab stop by the control, described by the reason", ({ name, field }) => {
      render(field);
      expect(tabStop()).toHaveAccessibleName(name);
      expect(tabStop()).toHaveAccessibleDescription(reason);
    });

    it("falls back to the reason as the name when the control has none", () => {
      render(
        <DisabledTooltip disabled disabledReason={reason}>
          <input disabled />
        </DisabledTooltip>
      );
      expect(tabStop()).toHaveAccessibleName(reason);
      expect(tabStop()).not.toHaveAttribute("aria-describedby");
    });

    it("describes a still-focusable control instead of adding a second tab stop", async () => {
      const user = userEvent.setup();
      render(
        <Select
          label="Plan"
          options={[{ value: "a", label: "A" }]}
          disabled
          disabledReason={reason}
        />
      );

      await user.tab();

      const trigger = screen.getByRole("combobox");
      expect(trigger).toHaveFocus();
      expect(trigger).toHaveAccessibleDescription(reason);
      expect(screen.queryByRole("group")).not.toBeInTheDocument();
      expect(await screen.findByRole("tooltip")).toHaveTextContent(reason);
      expect(trigger).toHaveFocus();

      await user.keyboard("{Enter}");
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    });

    it("describes a link control instead of adding a second tab stop", () => {
      render(
        <DisabledTooltip disabled disabledReason={reason}>
          <a href="/export" aria-disabled="true">
            Export
          </a>
        </DisabledTooltip>
      );
      expect(screen.getByRole("link")).toHaveAccessibleDescription(reason);
      expect(screen.queryByRole("group")).not.toBeInTheDocument();
    });

    it("keeps the tab stop when a link sits beside a natively disabled control", () => {
      render(
        <DisabledTooltip disabled disabledReason={reason}>
          <label>
            <input type="checkbox" disabled /> Accept the <a href="/terms">terms</a>
          </label>
        </DisabledTooltip>
      );
      expect(tabStop()).toBeDefined();
      expect(screen.getByRole("link")).not.toHaveAttribute("aria-describedby");
    });

    it("keeps the control's own description alongside the reason", () => {
      render(
        <DisabledTooltip disabled disabledReason={reason}>
          <button type="button" aria-disabled="true" aria-describedby="hint">
            Save
          </button>
        </DisabledTooltip>
      );
      const describedBy = screen.getByRole("button").getAttribute("aria-describedby")!.split(" ");
      expect(describedBy).toContain("hint");
      expect(describedBy).toHaveLength(2);
    });

    it("moves the tab stop when the control stops being focusable", () => {
      const wrap = (nativelyDisabled: boolean) => (
        <DisabledTooltip disabled disabledReason={reason}>
          <button type="button" disabled={nativelyDisabled}>
            Save
          </button>
        </DisabledTooltip>
      );
      const { rerender } = render(wrap(false));
      expect(screen.queryByRole("group")).not.toBeInTheDocument();

      rerender(wrap(true));

      expect(tabStop()).toHaveAccessibleName("Save");
      expect(screen.getByRole("button")).not.toHaveAttribute("aria-describedby");

      rerender(wrap(false));

      expect(screen.queryByRole("group")).not.toBeInTheDocument();
      expect(screen.getByRole("button")).toHaveAccessibleDescription(reason);
    });
  });
});
