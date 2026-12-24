import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { describe, it, expect, vi } from "vitest";
import { FIELD_WIDGETS, FieldWidget, formatMinorUnits } from "./FieldWidget.js";
import type { FieldDescriptor } from "./useChatStream.js";

const KINDS: FieldDescriptor["kind"][] = [
  "text",
  "longText",
  "number",
  "money",
  "boolean",
  "date",
  "time",
  "partySize",
  "table",
  "days",
  "tags",
  "select",
];

function descriptor(kind: FieldDescriptor["kind"], value: unknown): FieldDescriptor {
  return {
    field: `f_${kind}`,
    kind,
    label: `Label ${kind}`,
    value,
    options: [
      { value: "a", label: "Alpha" },
      { value: "b", label: "Beta" },
    ],
  };
}

const SAMPLE: Record<FieldDescriptor["kind"], unknown> = {
  text: "Hello",
  longText: "Some notes",
  number: 4,
  money: 1250,
  boolean: true,
  date: "2026-12-05",
  time: "19:30",
  partySize: 2,
  table: "a",
  days: ["mon", "tue"],
  tags: ["vegan"],
  select: "a",
};

describe("FieldWidget", () => {
  it("has a widget for every kind", () => {
    expect(Object.keys(FIELD_WIDGETS).sort()).toEqual([...KINDS].sort());
  });

  it.each(KINDS)("renders %s in read mode with its label", (kind) => {
    render(<FieldWidget mode="read" descriptor={descriptor(kind, SAMPLE[kind])} />);
    expect(screen.getByText(`Label ${kind}`)).toBeInTheDocument();
  });

  it.each(KINDS)("shows a clear empty state for %s when the value is empty", (kind) => {
    const empty = kind === "days" || kind === "tags" ? [] : null;
    render(<FieldWidget mode="read" descriptor={descriptor(kind, empty)} />);
    expect(screen.getByText("Not set")).toBeInTheDocument();
  });

  it.each(KINDS)("renders %s in edit mode with an accessible name", (kind) => {
    render(
      <FieldWidget mode="edit" descriptor={descriptor(kind, SAMPLE[kind])} onChange={vi.fn()} />
    );
    expect(screen.getAllByText(`Label ${kind}`).length).toBeGreaterThan(0);
  });

  it("formats integer minor units without float math", () => {
    expect(formatMinorUnits(1250)).toBe("$12.50");
    expect(formatMinorUnits(5)).toBe("$0.05");
    expect(formatMinorUnits(123456789012)).toBe("$1,234,567,890.12");
    expect(formatMinorUnits(-1999)).toBe("-$19.99");
  });

  it("renders money in read mode from minor units", () => {
    render(<FieldWidget mode="read" descriptor={descriptor("money", 1250)} />);
    expect(screen.getByText("$12.50")).toBeInTheDocument();
  });

  it("does not shift a date with the browser time zone", () => {
    render(<FieldWidget mode="read" descriptor={descriptor("date", "2026-12-05")} />);
    expect(screen.getByText(/December 5, 2026/)).toBeInTheDocument();
  });

  it("shows the error text accessibly in edit mode", () => {
    render(
      <FieldWidget
        mode="edit"
        descriptor={{ ...descriptor("text", ""), error: "Name is required" }}
        onChange={vi.fn()}
      />
    );
    const input = screen.getByRole("textbox", { name: /Label text/ });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Name is required")).toBeInTheDocument();
  });

  it("forwards min to a number field so Decrease stops at the minimum", async () => {
    const onChange = vi.fn();
    render(
      <FieldWidget
        mode="edit"
        descriptor={{ ...descriptor("number", 1), min: 1 }}
        onChange={onChange}
      />
    );
    expect(screen.getByRole("button", { name: "Decrease" })).toBeDisabled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("clamps a typed negative number to the field min on blur", async () => {
    const onChange = vi.fn();
    render(
      <FieldWidget
        mode="edit"
        descriptor={{ ...descriptor("number", 4), min: 1 }}
        onChange={onChange}
      />
    );
    const input = screen.getByRole("spinbutton", { name: /Label number/ });
    await userEvent.clear(input);
    await userEvent.type(input, "-3");
    await userEvent.tab();
    expect(onChange).toHaveBeenLastCalledWith(1);
  });

  it("calls onChange with the typed text value", async () => {
    const onChange = vi.fn();
    render(<FieldWidget mode="edit" descriptor={descriptor("text", "")} onChange={onChange} />);
    await userEvent.type(screen.getByRole("textbox", { name: /Label text/ }), "A");
    expect(onChange).toHaveBeenLastCalledWith("A");
  });

  it("parses typed money into integer minor units", async () => {
    const onChange = vi.fn();
    render(<FieldWidget mode="edit" descriptor={descriptor("money", 0)} onChange={onChange} />);
    const input = screen.getByRole("textbox", { name: /Label money/ });
    await userEvent.clear(input);
    await userEvent.type(input, "12.5");
    expect(onChange).toHaveBeenLastCalledWith(1250);
  });

  it("toggles a boolean", async () => {
    const onChange = vi.fn();
    render(
      <FieldWidget mode="edit" descriptor={descriptor("boolean", false)} onChange={onChange} />
    );
    await userEvent.click(screen.getByRole("switch", { name: /Label boolean/ }));
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it("selects days with checkboxes", async () => {
    const onChange = vi.fn();
    render(
      <FieldWidget
        mode="edit"
        descriptor={{
          ...descriptor("days", ["mon"]),
          options: [
            { value: "mon", label: "Monday" },
            { value: "tue", label: "Tuesday" },
          ],
        }}
        onChange={onChange}
      />
    );
    await userEvent.click(screen.getByRole("checkbox", { name: "Tuesday" }));
    expect(onChange).toHaveBeenLastCalledWith(["mon", "tue"]);
  });

  it("wraps many tags in read mode", () => {
    const tags = Array.from({ length: 30 }, (_, i) => `tag-number-${i}`);
    render(<FieldWidget mode="read" descriptor={descriptor("tags", tags)} />);
    expect(screen.getAllByText(/tag-number-/)).toHaveLength(30);
  });

  it("has no axe violations in read mode", async () => {
    const { container } = render(
      <dl>
        {KINDS.map((k) => (
          <FieldWidget key={k} mode="read" descriptor={descriptor(k, SAMPLE[k])} />
        ))}
      </dl>
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
