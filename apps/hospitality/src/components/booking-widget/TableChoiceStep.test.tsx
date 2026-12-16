import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { ComponentPropsWithRef } from "react";
import { TableChoiceStep } from "./TableChoiceStep.js";
import type { PublicTableMapTable } from "@mbe/api-client";

vi.mock("@mattbutlerengineering/rialto", () => ({
  Button: ({ children, ...props }: ComponentPropsWithRef<"button">) => (
    <button {...props}>{children}</button>
  ),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts ? `${key}:${JSON.stringify(opts)}` : key,
  }),
}));

function table(over: Partial<PublicTableMapTable>): PublicTableMapTable {
  return {
    id: "t1",
    name: "T1",
    shapeMetadata: null,
    capacity: 4,
    features: [],
    available: true,
    ...over,
  };
}

const tables = [
  table({ id: "t1", name: "Window 1", capacity: 4, features: ["window"] }),
  table({ id: "t2", name: "Booth 2", capacity: 6 }),
  table({ id: "t3", name: "Taken 3", capacity: 4, available: false }),
  table({ id: "t4", name: "Bar 4", capacity: 2 }),
];

describe("TableChoiceStep", () => {
  it("lists only free tables that fit the party, with seats and features", () => {
    render(<TableChoiceStep tables={tables} partySize={4} notice={null} onChoose={vi.fn()} />);
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[0]?.textContent).toContain("Window 1");
    expect(options[0]?.textContent).toContain("window");
    expect(screen.queryByText(/Taken 3/)).toBeNull();
    expect(screen.queryByText(/Bar 4/)).toBeNull();
  });

  it("choosing a table reports its id", () => {
    const onChoose = vi.fn();
    render(<TableChoiceStep tables={tables} partySize={4} notice={null} onChoose={onChoose} />);
    fireEvent.click(screen.getAllByRole("option")[1]!);
    expect(onChoose).toHaveBeenCalledWith("t2");
  });

  it("Any table reports null and is always offered", () => {
    const onChoose = vi.fn();
    render(<TableChoiceStep tables={[]} partySize={4} notice={null} onChoose={onChoose} />);
    fireEvent.click(screen.getByRole("button", { name: "bookingWidget.tableChoice.anyTable" }));
    expect(onChoose).toHaveBeenCalledWith(null);
  });

  it("selects with Enter through the roving listbox", () => {
    const onChoose = vi.fn();
    render(<TableChoiceStep tables={tables} partySize={4} notice={null} onChoose={onChoose} />);
    const options = screen.getAllByRole("option");
    fireEvent.keyDown(options[0]!, { key: "ArrowDown" });
    fireEvent.keyDown(options[1]!, { key: "Enter" });
    expect(onChoose).toHaveBeenCalledWith("t2");
  });

  it("Back returns to the time list", () => {
    const onBack = vi.fn();
    render(
      <TableChoiceStep
        tables={tables}
        partySize={4}
        notice={null}
        onChoose={vi.fn()}
        onBack={onBack}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "bookingWidget.tableChoice.back" }));
    expect(onBack).toHaveBeenCalled();
  });

  it("shows the lost-race notice", () => {
    render(
      <TableChoiceStep
        tables={tables}
        partySize={4}
        notice="Someone just grabbed that one"
        onChoose={vi.fn()}
      />
    );
    expect(screen.getByRole("alert").textContent).toContain("Someone just grabbed that one");
  });
});
