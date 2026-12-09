import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Input } from "../Input/Input";
import { Select } from "../Select/Select";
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
    it("puts a named tab stop around a natively disabled control", async () => {
      const user = userEvent.setup();
      render(<Input label="Username" disabled disabledReason="Set at registration" />);

      await user.tab();

      expect(screen.getByRole("group", { name: "Set at registration" })).toHaveFocus();
      expect(screen.getByRole("textbox")).toBeDisabled();
    });

    it("shows the tooltip when the tab stop takes focus", async () => {
      const user = userEvent.setup();
      render(<Input label="Username" disabled disabledReason="Set at registration" />);

      await user.tab();

      expect(await screen.findByRole("tooltip")).toHaveTextContent("Set at registration");
    });

    it("describes a still-focusable control instead of adding a second tab stop", async () => {
      const user = userEvent.setup();
      render(
        <Select
          label="Plan"
          options={[{ value: "a", label: "A" }]}
          disabled
          disabledReason="Ask an admin"
        />
      );

      await user.tab();

      const trigger = screen.getByRole("combobox");
      expect(trigger).toHaveFocus();
      expect(trigger).toHaveAccessibleDescription("Ask an admin");
      expect(screen.queryByRole("group")).not.toBeInTheDocument();
      expect(await screen.findByRole("tooltip")).toHaveTextContent("Ask an admin");

      await user.keyboard("{Enter}");
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    });

    it("keeps the control's own description alongside the reason", () => {
      render(
        <DisabledTooltip disabled disabledReason="Ask an admin">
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
        <DisabledTooltip disabled disabledReason="Ask an admin">
          <button type="button" disabled={nativelyDisabled}>
            Save
          </button>
        </DisabledTooltip>
      );
      const { rerender } = render(wrap(false));
      expect(screen.queryByRole("group")).not.toBeInTheDocument();

      rerender(wrap(true));

      expect(screen.getByRole("group", { name: "Ask an admin" })).toHaveAttribute("tabindex", "0");
      expect(screen.getByRole("button")).not.toHaveAttribute("aria-describedby");
    });
  });
});
