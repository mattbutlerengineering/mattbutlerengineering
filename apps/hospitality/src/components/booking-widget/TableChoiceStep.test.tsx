import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import type { ComponentPropsWithRef, HTMLAttributes, ReactNode } from "react";
import { TableChoiceStep } from "./TableChoiceStep.js";
import type { PublicTableMapTable } from "@mbe/api-client";

vi.mock("@mattbutlerengineering/rialto", () => ({
  Skeleton: () => <div data-testid="map-skeleton" />,
  SkeletonGroup: ({ children }: { children: ReactNode }) => <div role="status">{children}</div>,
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
    guestView,
    floorPlan,
  }: {
    guestView?: boolean;
    floorPlan: { layoutJson: { width: number; height: number } };
    tables: Array<{
      id: string;
      name: string;
      maxCovers: number | null;
      isActive: boolean;
      shapeMetadata: { x: number; y: number };
    }>;
    tableStatuses: Map<string, string>;
    onTableSelect: (id: string | null) => void;
    selectedTableId: string | null;
    readOnly?: boolean;
  }) => {
    if (canvasProps.throwOnRender) throw new Error("konva boom");
    return (
      <div
        data-testid="map"
        data-readonly={String(readOnly)}
        data-selected={selectedTableId ?? ""}
        data-guest={String(guestView ?? false)}
        data-plan={`${floorPlan.layoutJson.width}x${floorPlan.layoutJson.height}`}
      >
        {tables.map((t) => (
          <button
            key={t.id}
            type="button"
            data-status={tableStatuses.get(t.id)}
            data-most={t.maxCovers}
            data-active={String(t.isActive)}
            data-at={`${t.shapeMetadata.x},${t.shapeMetadata.y}`}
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

describe("TableChoiceStep layout", () => {
  it("stacks a row's name and details inside their own column (#15296)", () => {
    render(<TableChoiceStep tables={tables} notice={null} onChoose={vi.fn()} />);
    const option = screen.getAllByRole("option")[0]!;
    const column = within(option).getByText("Window 1").parentElement!;
    expect(column).not.toBe(option);
    expect(column.className).toContain("optionBody");
  });

  it("puts the preview after the list so it can stay at the bottom of the screen (#15295)", () => {
    render(<TableChoiceStep tables={tables} notice={null} onChoose={vi.fn()} />);
    fireEvent.click(screen.getAllByRole("option")[0]!);
    const list = screen.getByRole("listbox");
    const preview = screen.getByTestId("table-selection-preview");
    expect(list.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("guest concierge clearance", () => {
  const css = (path: string) => readFileSync(join(import.meta.dirname, path), "utf-8");

  it("pins the preview above the concierge pill where there is one (#15295)", () => {
    expect(css("../../pages/PublicBookingPage.module.css")).toMatch(
      /\.withConciergeClearance\s*\{[^}]*--concierge-clearance:/
    );
    expect(css("TableChoiceStep.module.css")).toMatch(
      /\.preview\s*\{[^}]*inset-block-end:\s*var\(--concierge-clearance,/
    );
    // A focused row has to clear the raised preview too (WCAG 2.4.11).
    expect(css("TableChoiceStep.module.css")).toMatch(
      /scroll-margin-block-end:\s*calc\(14rem \+ var\(--concierge-clearance, 0px\)\)/
    );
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

  it("asks for the guest view and marks an unpickable table inactive, not seated (#15294)", async () => {
    render(<TableChoiceStep tables={mapped} notice={null} onChoose={vi.fn()} />);
    const map = await screen.findByTestId("map");
    expect(map.dataset.guest).toBe("true");
    const taken = within(map).getByRole("button", { name: "map:Taken 3" });
    expect(taken.dataset.active).toBe("false");
    expect(taken.dataset.status).toBe("available");
    expect(within(map).getByRole("button", { name: "map:Window 1" }).dataset.active).toBe("true");
  });

  it("frames the plan around the placed tables (#15297)", async () => {
    const far = [
      table({ id: "a", name: "A", shapeMetadata: { ...placed, x: 900, y: 700 } }),
      table({ id: "b", name: "B", shapeMetadata: { ...placed, x: 1300, y: 900 } }),
    ];
    render(<TableChoiceStep tables={far} notice={null} onChoose={vi.fn()} />);
    const map = await screen.findByTestId("map");
    // 48 of padding outside each table's own footprint (60x60, centred on x/y).
    expect(within(map).getByRole("button", { name: "map:A" }).dataset.at).toBe("78,78");
    expect(within(map).getByRole("button", { name: "map:B" }).dataset.at).toBe("478,278");
    expect(map.dataset.plan).toBe("556x356");
  });

  it("frames a rotated table by the space it actually takes (#15297)", async () => {
    const long = { x: 500, y: 500, width: 300, height: 60, rotation: 90, shape: "rectangle" };
    render(
      <TableChoiceStep
        tables={[table({ id: "a", name: "A", shapeMetadata: long })]}
        notice={null}
        onChoose={vi.fn()}
      />
    );
    const map = await screen.findByTestId("map");
    // Turned a quarter, it is 60 wide and 300 tall: 300 + 48 of padding each side.
    expect(map.dataset.plan).toBe("400x396");
  });

  it("highlights free fitting tables and leaves out tables with no position", async () => {
    render(<TableChoiceStep tables={mapped} notice={null} onChoose={vi.fn()} />);
    const map = await screen.findByTestId("map");
    expect(within(map).getByRole("button", { name: "map:Window 1" }).dataset.status).toBe(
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
