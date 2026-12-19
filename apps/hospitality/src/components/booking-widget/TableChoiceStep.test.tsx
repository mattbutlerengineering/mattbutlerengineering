import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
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

const canvasProps = vi.hoisted(() => ({ throwOnRender: false }));
vi.mock("../floor-plan/FloorPlanCanvas", () => ({
  FloorPlanCanvas: ({
    tables,
    tableStatuses,
    onTableSelect,
    readOnly,
  }: {
    tables: Array<{ id: string; name: string }>;
    tableStatuses: Map<string, string>;
    onTableSelect: (id: string | null) => void;
    readOnly?: boolean;
  }) => {
    if (canvasProps.throwOnRender) throw new Error("konva boom");
    return (
      <div data-testid="map" data-readonly={String(readOnly)}>
        {tables.map((t) => (
          <button
            key={t.id}
            type="button"
            data-status={tableStatuses.get(t.id)}
            onClick={() => onTableSelect(t.id)}
          >
            map:{t.name}
          </button>
        ))}
      </div>
    );
  },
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

  it("marks the chosen table selected so a busy wait still shows which one", () => {
    const onChoose = vi.fn();
    render(<TableChoiceStep tables={tables} partySize={4} notice={null} onChoose={onChoose} />);
    const options = screen.getAllByRole("option");
    fireEvent.click(options[1]!);
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    expect(options[0]).toHaveAttribute("aria-selected", "false");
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

describe("TableChoiceStep map", () => {
  const placed = { x: 100, y: 80, width: 60, height: 60, shape: "square" };
  const mapped = [
    table({ id: "t1", name: "Window 1", capacity: 4, shapeMetadata: placed }),
    table({ id: "t2", name: "Booth 2", capacity: 6, shapeMetadata: { ...placed, x: 300 } }),
    table({ id: "t3", name: "Taken 3", capacity: 4, available: false, shapeMetadata: placed }),
    table({ id: "t5", name: "Unplaced 5", capacity: 4 }),
  ];

  it("tapping a table on the map reports its id", async () => {
    const onChoose = vi.fn();
    render(<TableChoiceStep tables={mapped} partySize={4} notice={null} onChoose={onChoose} />);
    const map = await screen.findByTestId("map");
    expect(map.getAttribute("data-readonly")).toBe("true");
    fireEvent.click(within(map).getByRole("button", { name: "map:Booth 2" }));
    expect(onChoose).toHaveBeenCalledWith("t2");
  });

  it("highlights free fitting tables and leaves out tables with no position", async () => {
    render(<TableChoiceStep tables={mapped} partySize={4} notice={null} onChoose={vi.fn()} />);
    const map = await screen.findByTestId("map");
    expect(within(map).getByRole("button", { name: "map:Window 1" }).dataset.status).toBe(
      "available"
    );
    expect(within(map).getByRole("button", { name: "map:Taken 3" }).dataset.status).not.toBe(
      "available"
    );
    expect(within(map).queryByRole("button", { name: "map:Unplaced 5" })).toBeNull();
  });

  it("keeps the listbox when the map fails to render", async () => {
    canvasProps.throwOnRender = true;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onChoose = vi.fn();
    render(<TableChoiceStep tables={mapped} partySize={4} notice={null} onChoose={onChoose} />);
    const options = await screen.findAllByRole("option");
    expect(screen.queryByTestId("map")).toBeNull();
    fireEvent.click(options[0]!);
    expect(onChoose).toHaveBeenCalledWith("t1");
    spy.mockRestore();
    canvasProps.throwOnRender = false;
  });

  it("shows no map when no table has a position", () => {
    render(<TableChoiceStep tables={tables} partySize={4} notice={null} onChoose={vi.fn()} />);
    expect(screen.queryByTestId("map")).toBeNull();
  });
});
