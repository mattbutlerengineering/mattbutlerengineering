import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import type { ComponentPropsWithRef, HTMLAttributes, ReactNode } from "react";
import { TableChoiceStep } from "./TableChoiceStep.js";
import type { PublicTableMapTable } from "@mbe/api-client";

vi.mock("@mattbutlerengineering/rialto", () => ({
  Button: ({ children, ...props }: ComponentPropsWithRef<"button">) => (
    <button {...props}>{children}</button>
  ),
  Text: ({
    as: Tag = "span",
    children,
    ...props
  }: HTMLAttributes<HTMLElement> & { as?: "span" | "p" }) => <Tag {...props}>{children}</Tag>,
  Alert: ({
    children,
    variant,
    title,
  }: {
    children: ReactNode;
    variant: string;
    title?: string;
  }) => (
    <div data-testid="alert" data-variant={variant}>
      {title && <p>{title}</p>}
      {children}
    </div>
  ),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts ? `${key}:${JSON.stringify(opts)}` : key,
    i18n: { language: "en-US" },
  }),
}));

const canvasProps = vi.hoisted(() => ({ throwOnRender: false }));
vi.mock("../floor-plan/FloorPlanCanvas", () => ({
  FloorPlanCanvas: ({
    tables,
    tableStatuses,
    onTableSelect,
    selectedTableId,
    readOnly,
  }: {
    tables: Array<{ id: string; name: string; maxCovers: number | null }>;
    tableStatuses: Map<string, string>;
    onTableSelect: (id: string | null) => void;
    selectedTableId: string | null;
    readOnly?: boolean;
  }) => {
    if (canvasProps.throwOnRender) throw new Error("konva boom");
    return (
      <div data-testid="map" data-readonly={String(readOnly)} data-selected={selectedTableId ?? ""}>
        {tables.map((t) => (
          <button
            key={t.id}
            type="button"
            data-status={tableStatuses.get(t.id)}
            data-most={t.maxCovers}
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
    upgradeFeeCents: null,
    minimumSpendCents: null,
    available: true,
    ...over,
  };
}

const tables = [
  table({
    id: "t1",
    name: "Window 1",
    capacity: 4,
    features: ["window"],
    upgradeFeeCents: 2500,
    minimumSpendCents: 15000,
  }),
  table({ id: "t2", name: "Booth 2", capacity: 6 }),
  table({ id: "t3", name: "Taken 3", capacity: 4, available: false }),
  table({ id: "t4", name: "Bar 4", capacity: 2, available: false }),
];
/** The server's answer for a smaller party: Bar 4 takes it too. */
const tablesForTwo = tables.map((x) => (x.id === "t4" ? { ...x, available: true } : x));

describe("TableChoiceStep", () => {
  it("lists only free tables that fit the party, with seats, features, and pricing badges", () => {
    render(<TableChoiceStep tables={tables} notice={null} onChoose={vi.fn()} />);
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[0]?.textContent).toContain("Window 1");
    expect(options[0]?.textContent).toContain("window");
    expect(options[0]?.textContent).toContain("bookingWidget.tableChoice.upgradeFeeBadge");
    expect(options[0]?.textContent).toContain("$25.00");
    expect(options[0]?.textContent).toContain("bookingWidget.tableChoice.minimumSpendBadge");
    expect(options[0]?.textContent).toContain("$150.00");
    expect(options[1]?.textContent).toContain("bookingWidget.tableChoice.free");
    expect(screen.queryByText(/Taken 3/)).toBeNull();
    expect(screen.queryByText(/Bar 4/)).toBeNull();
  });

  it("offers a free table set to take more than its seats (#14481)", () => {
    // The server's "available" already means "free, and takes this party".
    render(<TableChoiceStep tables={[table({ capacity: 4 })]} notice={null} onChoose={vi.fn()} />);
    expect(screen.getAllByRole("option")).toHaveLength(1);
  });

  it("selecting a table opens a preview with details and waits for Confirm this table before locking hold (#12876)", () => {
    const onChoose = vi.fn();
    render(<TableChoiceStep tables={tables} notice={null} onChoose={onChoose} />);
    fireEvent.click(screen.getAllByRole("option")[0]!);
    expect(onChoose).not.toHaveBeenCalled();

    const preview = screen.getByTestId("table-selection-preview");
    expect(preview.textContent).toContain("Window 1");
    expect(preview.textContent).toContain("window");
    expect(preview.textContent).toContain("$25.00");
    expect(preview.textContent).toContain("$150.00");

    fireEvent.click(
      within(preview).getByRole("button", { name: "bookingWidget.tableChoice.confirmTable" })
    );
    expect(onChoose).toHaveBeenCalledWith("t1");
  });

  it("Any table reports null immediately and is explicitly labelled free", () => {
    const onChoose = vi.fn();
    render(<TableChoiceStep tables={[]} notice={null} onChoose={onChoose} />);
    const anyBtn = screen.getByRole("button", { name: /bookingWidget\.tableChoice\.anyTable/ });
    expect(anyBtn.textContent).toContain("bookingWidget.tableChoice.free");
    fireEvent.click(anyBtn);
    expect(onChoose).toHaveBeenCalledWith(null);
  });

  it("selects into preview with Enter through the roving listbox, then confirms via CTA", () => {
    const onChoose = vi.fn();
    render(<TableChoiceStep tables={tables} notice={null} onChoose={onChoose} />);
    const options = screen.getAllByRole("option");
    fireEvent.keyDown(options[0]!, { key: "ArrowDown" });
    fireEvent.keyDown(options[1]!, { key: "Enter" });
    expect(onChoose).not.toHaveBeenCalled();
    const preview = screen.getByTestId("table-selection-preview");
    expect(preview.textContent).toContain("Booth 2");
    fireEvent.click(
      within(preview).getByRole("button", { name: "bookingWidget.tableChoice.confirmTable" })
    );
    expect(onChoose).toHaveBeenCalledWith("t2");
  });

  it("previews a directly focused non-first table on Enter", () => {
    render(<TableChoiceStep tables={tables} notice={null} onChoose={vi.fn()} />);
    const options = screen.getAllByRole("option");
    fireEvent.focus(options[1]!);
    fireEvent.keyDown(options[1]!, { key: "Enter" });
    const preview = screen.getByTestId("table-selection-preview");
    expect(preview.textContent).toContain("Booth 2");
    expect(preview.textContent).not.toContain("Window 1");
  });

  it("moves from a directly focused non-first table on ArrowUp", () => {
    render(<TableChoiceStep tables={tablesForTwo} notice={null} onChoose={vi.fn()} />);
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(3);
    fireEvent.focus(options[2]!);
    fireEvent.keyDown(options[2]!, { key: "ArrowUp" });
    expect(options[1]?.getAttribute("tabindex")).toBe("0");
    expect(options[2]?.getAttribute("tabindex")).toBe("-1");
  });

  it("syncs roving tabindex on focus and handles direct-focus Space and ArrowDown", () => {
    render(<TableChoiceStep tables={tablesForTwo} notice={null} onChoose={vi.fn()} />);
    const options = screen.getAllByRole("option");
    fireEvent.focus(options[1]!);
    expect(options[1]?.getAttribute("tabindex")).toBe("0");
    expect(options[0]?.getAttribute("tabindex")).toBe("-1");

    fireEvent.keyDown(options[1]!, { key: " " });
    expect(screen.getByTestId("table-selection-preview").textContent).toContain("Booth 2");

    fireEvent.keyDown(options[1]!, { key: "ArrowDown" });
    expect(options[2]?.getAttribute("tabindex")).toBe("0");
    expect(options[1]?.getAttribute("tabindex")).toBe("-1");
  });

  it("does not steal focus on list shrink after pressing a boundary key", () => {
    const { rerender } = render(
      <TableChoiceStep tables={tablesForTwo} notice={null} onChoose={vi.fn()} />
    );
    const options = screen.getAllByRole("option");
    fireEvent.focus(options[2]!);
    fireEvent.keyDown(options[2]!, { key: "ArrowDown" });

    const anyTableButton = screen.getByRole("button", {
      name: /bookingWidget\.tableChoice\.anyTable/,
    });
    anyTableButton.focus();
    expect(document.activeElement).toBe(anyTableButton);

    rerender(
      <TableChoiceStep
        tables={tables.slice(0, 2)}
        notice="Someone just grabbed that one"
        onChoose={vi.fn()}
      />
    );
    expect(document.activeElement).toBe(anyTableButton);
  });

  it("keeps a valid tab stop and Enter/Space preview as choices shrink from 3 to 2 to 0", () => {
    const { rerender } = render(
      <TableChoiceStep tables={tablesForTwo} notice={null} onChoose={vi.fn()} />
    );
    const initial = screen.getAllByRole("option");
    fireEvent.focus(initial[2]!);
    expect(initial[2]?.getAttribute("tabindex")).toBe("0");

    rerender(<TableChoiceStep tables={tables.slice(0, 2)} notice="Lost race" onChoose={vi.fn()} />);
    const remaining = screen.getAllByRole("option");
    expect(remaining).toHaveLength(2);
    expect(remaining[1]?.getAttribute("tabindex")).toBe("0");
    fireEvent.keyDown(remaining[1]!, { key: "Enter" });
    expect(screen.getByTestId("table-selection-preview").textContent).toContain("Booth 2");

    rerender(<TableChoiceStep tables={[]} notice="None left" onChoose={vi.fn()} />);
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.queryByTestId("table-selection-preview")).toBeNull();
  });

  it("marks the chosen table selected so a busy wait still shows which one", () => {
    const onChoose = vi.fn();
    render(<TableChoiceStep tables={tables} notice={null} onChoose={onChoose} />);
    const options = screen.getAllByRole("option");
    fireEvent.click(options[1]!);
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    expect(options[0]).toHaveAttribute("aria-selected", "false");
  });

  it("Back returns to the time list", () => {
    const onBack = vi.fn();
    render(<TableChoiceStep tables={tables} notice={null} onChoose={vi.fn()} onBack={onBack} />);
    fireEvent.click(screen.getByRole("button", { name: "bookingWidget.tableChoice.back" }));
    expect(onBack).toHaveBeenCalled();
  });

  it("shows the lost-race notice", () => {
    render(
      <TableChoiceStep tables={tables} notice="Someone just grabbed that one" onChoose={vi.fn()} />
    );
    expect(screen.getByRole("alert").textContent).toContain("Someone just grabbed that one");
  });

  it("shows a hold error instead of leaving the guest on a silently-stopped spinner (#14891)", () => {
    render(
      <TableChoiceStep
        tables={tables}
        notice={null}
        onChoose={vi.fn()}
        error="We couldn't hold that table. Please try again."
      />
    );
    const alert = screen.getByTestId("alert");
    expect(alert).toHaveAttribute("data-variant", "error");
    expect(alert.textContent).toContain("We couldn't hold that table. Please try again.");
  });

  it("renders no error alert when error is null", () => {
    render(<TableChoiceStep tables={tables} notice={null} onChoose={vi.fn()} error={null} />);
    expect(screen.queryByTestId("alert")).not.toBeInTheDocument();
  });
});

describe("TableChoiceStep map", () => {
  const placed = { x: 100, y: 80, width: 60, height: 60, shape: "square" };
  const mapped = [
    table({
      id: "t1",
      name: "Window 1",
      capacity: 4,
      upgradeFeeCents: 2500,
      shapeMetadata: placed,
    }),
    table({
      id: "t2",
      name: "Booth 2",
      capacity: 6,
      minimumSpendCents: 10000,
      shapeMetadata: { ...placed, x: 300 },
    }),
    table({ id: "t3", name: "Taken 3", capacity: 4, available: false, shapeMetadata: placed }),
    table({ id: "t5", name: "Unplaced 5", capacity: 4 }),
  ];

  it("tapping a table on the map opens its preview and highlights it before confirming (#12876)", async () => {
    const onChoose = vi.fn();
    render(<TableChoiceStep tables={mapped} notice={null} onChoose={onChoose} />);
    const map = await screen.findByTestId("map");
    expect(map.getAttribute("data-readonly")).toBe("true");
    fireEvent.click(within(map).getByRole("button", { name: "map:Booth 2" }));
    expect(onChoose).not.toHaveBeenCalled();
    expect(map.getAttribute("data-selected")).toBe("t2");

    const preview = screen.getByTestId("table-selection-preview");
    expect(preview.textContent).toContain("Booth 2");
    expect(preview.textContent).toContain("$100.00");

    fireEvent.click(
      within(preview).getByRole("button", { name: "bookingWidget.tableChoice.confirmTable" })
    );
    expect(onChoose).toHaveBeenCalledWith("t2");
  });

  it("highlights free fitting tables and leaves out tables with no position", async () => {
    render(<TableChoiceStep tables={mapped} notice={null} onChoose={vi.fn()} />);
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
    render(<TableChoiceStep tables={mapped} notice={null} onChoose={onChoose} />);
    const options = await screen.findAllByRole("option");
    expect(screen.queryByTestId("map")).toBeNull();
    fireEvent.click(options[0]!);
    const preview = screen.getByTestId("table-selection-preview");
    fireEvent.click(
      within(preview).getByRole("button", { name: "bookingWidget.tableChoice.confirmTable" })
    );
    expect(onChoose).toHaveBeenCalledWith("t1");
    spy.mockRestore();
    canvasProps.throwOnRender = false;
  });

  it("shows the most a table takes, not its usual seats (#14539)", async () => {
    render(
      <TableChoiceStep
        tables={[table({ capacity: 8, maxCovers: 10, shapeMetadata: placed })]}
        notice={null}
        onChoose={vi.fn()}
      />
    );
    const tenSeats = 'bookingWidget.tableChoice.seats:{"count":10}';
    const option = screen.getByRole("option");
    expect(option).toHaveTextContent(tenSeats);
    fireEvent.click(option);
    expect(screen.getByTestId("table-selection-preview")).toHaveTextContent(tenSeats);
    const map = await screen.findByTestId("map");
    expect(within(map).getByRole("button").dataset.most).toBe("10");
  });

  it("shows no map when no table has a position", () => {
    render(<TableChoiceStep tables={tables} notice={null} onChoose={vi.fn()} />);
    expect(screen.queryByTestId("map")).toBeNull();
  });
});
