import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { DriverList } from "./DriverList";
import { DriverProvider } from "./DriverProvider";

// ---------------------------------------------------------------------------
// Behavioral mock of @mattbutlerengineering/rialto (house pattern — the real
// package resolves to an unbuilt dist in worktrees). Table renders one row per
// driver via the page's own column render() functions; DropdownMenu renders
// every item as a plain button (skips the open-trigger step, which isn't
// under test here); ConfirmDialog renders its confirm/cancel buttons whenever
// `open` is true. useToast is a spy so the delete flow's toast() call — title,
// variant, and the Undo action — can be asserted directly, the same pattern
// SignIn.test.tsx and routes.test.tsx use.
// ---------------------------------------------------------------------------
const toastSpy = vi.hoisted(() => vi.fn());

vi.mock("@mattbutlerengineering/rialto", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  // Renders `data` in the order the page passed it. Sort clicks only report the
  // next asc/desc state (same cycle as Table's manualSort); they do not reorder
  // rows. A page that slices before sorting fails the cross-page assertions.
  const Table = ({
    columns,
    data,
    rowKey,
    sort = null,
    onSortChange,
  }: {
    columns: {
      key: string;
      header: string;
      sortable?: boolean;
      render?: (row: Record<string, unknown>) => ReactNode;
    }[];
    data: Record<string, unknown>[];
    rowKey: (row: Record<string, unknown>) => string;
    sort?: { key: string; direction: "asc" | "desc" } | null;
    onSortChange?: (next: { key: string; direction: "asc" | "desc" }) => void;
  }) => (
    <table>
      <thead>
        <tr>
          {columns.map((col) => (
            <th key={col.key}>
              {col.sortable ? (
                <button
                  type="button"
                  onClick={() =>
                    onSortChange?.({
                      key: col.key,
                      direction: sort?.key === col.key && sort.direction === "asc" ? "desc" : "asc",
                    })
                  }
                >
                  {col.header}
                </button>
              ) : (
                col.header
              )}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {data.map((row) => (
          <tr key={rowKey(row)}>
            {columns.map((col) => (
              <td key={col.key}>{col.render ? col.render(row) : String(row[col.key] ?? "")}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
  const DropdownMenu = ({
    items,
  }: {
    items: { id?: string; type?: string; label?: string; onSelect?: () => void }[];
  }) => (
    <div>
      {items
        .filter((item) => item.type !== "divider")
        .map((item) => (
          <button key={item.id} type="button" onClick={item.onSelect}>
            {item.label}
          </button>
        ))}
    </div>
  );
  const ConfirmDialog = ({
    open,
    onConfirm,
    onCancel,
    title,
    description,
    confirmLabel,
  }: {
    open?: boolean;
    onConfirm?: () => void;
    onCancel?: () => void;
    title?: string;
    description?: string;
    confirmLabel?: string;
  }) =>
    open ? (
      <div role="alertdialog">
        <p>{title}</p>
        <p>{description}</p>
        <button type="button" onClick={onConfirm}>
          {confirmLabel}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    ) : null;
  // restoreDriver appends the restored row to the end of the list rather
  // than reinserting it at its original index, so it can land on a later
  // page — a real Pagination stub (not null) lets the test prove it via
  // the actual UI a user would click through, not just a row count.
  const Pagination = ({
    page,
    totalPages,
    onChange,
  }: {
    page: number;
    totalPages: number;
    onChange: (page: number) => void;
  }) => (
    <div>
      <span role="status">{`Page ${page} of ${totalPages}`}</span>
      {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
        <button
          key={p}
          type="button"
          aria-current={p === page ? "page" : undefined}
          onClick={() => onChange(p)}
        >
          Page {p}
        </button>
      ))}
    </div>
  );

  return {
    Avatar: () => null,
    Badge: Pass,
    Breadcrumb: () => null,
    Button: ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) => (
      <button type="button" onClick={onClick}>
        {children}
      </button>
    ),
    ConfirmDialog,
    DataList: () => null,
    Drawer: () => null,
    DropdownMenu,
    EmptyState: () => null,
    HoverCard: Pass,
    Input: ({
      value,
      onChange,
      placeholder,
    }: {
      value?: string;
      onChange?: (event: { target: { value: string } }) => void;
      placeholder?: string;
    }) => (
      <input
        aria-label="Search"
        placeholder={placeholder}
        value={value ?? ""}
        onChange={onChange}
      />
    ),
    Pagination,
    // Mirrors the real Select's naming contract: label="" renders no visible
    // label, so only aria-label/aria-labelledby can name the trigger button.
    Select: ({ label, "aria-label": ariaLabel }: { label?: string; "aria-label"?: string }) => (
      <button
        type="button"
        role="combobox"
        aria-controls="mock-listbox"
        aria-expanded={false}
        aria-label={label || ariaLabel}
      />
    ),
    Stat: () => null,
    Table,
    Text: Pass,
    useToast: () => ({ toast: toastSpy }),
  };
});

function renderDriverList() {
  return render(
    <MemoryRouter>
      <DriverProvider>
        <DriverList />
      </DriverProvider>
    </MemoryRouter>
  );
}

describe("DriverList — filter accessibility", () => {
  it("gives both filter Select triggers an accessible name (axe button-name)", () => {
    renderDriverList();

    const triggers = screen.getAllByRole("combobox");
    expect(triggers).toHaveLength(2);
    expect(screen.getByRole("combobox", { name: "Filter by team" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Filter by status" })).toBeInTheDocument();
  });
});

describe("DriverList — delete + undo", () => {
  beforeEach(() => {
    toastSpy.mockClear();
  });

  it("removes the driver, shows a toast with an Undo action, and restores the row on Undo", async () => {
    const user = userEvent.setup();
    renderDriverList();

    const row = screen.getByText("Charles Leclerc").closest("tr");
    expect(row).not.toBeNull();
    await user.click(within(row as HTMLElement).getByRole("button", { name: "Delete" }));

    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("Remove Charles Leclerc?");
    expect(dialog).toHaveTextContent("This action can be undone.");
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));

    expect(screen.queryByText("Charles Leclerc")).not.toBeInTheDocument();
    expect(toastSpy).toHaveBeenCalledTimes(1);
    const toastArg = toastSpy.mock.calls[0]![0];
    expect(toastArg.title).toContain("Charles Leclerc");
    expect(toastArg.action).toEqual(
      expect.objectContaining({ label: "Undo", onClick: expect.any(Function) })
    );

    act(() => {
      toastArg.action.onClick();
    });

    // The store appends restored rows to the end, so the reappeared driver
    // lands on the last page rather than back on page 1.
    await user.click(screen.getByRole("button", { name: "Page 2" }));
    expect(screen.getByText("Charles Leclerc")).toBeInTheDocument();
  });
});

const SEED_PAGE_1 = [
  "Charles Leclerc",
  "Lewis Hamilton",
  "Max Verstappen",
  "Lando Norris",
  "Carlos Sainz",
];

function visibleDriverNames(): string[] {
  return screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getByRole("link").textContent ?? "");
}

describe("DriverList — search", () => {
  it("keeps the first page when the search box contains only spaces", async () => {
    const user = userEvent.setup();
    renderDriverList();

    expect(visibleDriverNames()).toEqual(SEED_PAGE_1);

    await user.type(screen.getByRole("textbox", { name: "Search" }), "   ");

    expect(visibleDriverNames()).toEqual(SEED_PAGE_1);
    expect(screen.getByText("8 drivers")).toBeInTheDocument();
  });

  it("still narrows the table for a real name query", async () => {
    const user = userEvent.setup();
    renderDriverList();

    await user.type(screen.getByRole("textbox", { name: "Search" }), "piastri");

    expect(visibleDriverNames()).toEqual(["Oscar Piastri"]);
    expect(screen.getByText("1 driver")).toBeInTheDocument();
  });
});

describe("DriverList — sort across pages", () => {
  it("sorts all 8 drivers by points, then paginates", async () => {
    const user = userEvent.setup();
    renderDriverList();

    expect(visibleDriverNames()).toEqual(SEED_PAGE_1);
    expect(screen.getByRole("status")).toHaveTextContent("Page 1 of 2");
    expect(screen.getByText("8 drivers")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Points" }));

    expect(visibleDriverNames()).toEqual([
      "Oscar Piastri",
      "Charles Leclerc",
      "Lando Norris",
      "George Russell",
      "Carlos Sainz",
    ]);
    expect(screen.getByRole("status")).toHaveTextContent("Page 1 of 2");

    await user.click(screen.getByRole("button", { name: "Page 2" }));

    expect(visibleDriverNames()).toEqual(["Max Verstappen", "Sebastian Vettel", "Lewis Hamilton"]);
    expect(screen.getByRole("status")).toHaveTextContent("Page 2 of 2");
    expect(screen.getByText("8 drivers")).toBeInTheDocument();
  });

  it("sorts all 8 drivers by name, then paginates", async () => {
    const user = userEvent.setup();
    renderDriverList();

    await user.click(screen.getByRole("button", { name: "Driver" }));

    expect(visibleDriverNames()).toEqual([
      "Carlos Sainz",
      "Charles Leclerc",
      "George Russell",
      "Lando Norris",
      "Lewis Hamilton",
    ]);

    await user.click(screen.getByRole("button", { name: "Page 2" }));

    expect(visibleDriverNames()).toEqual(["Max Verstappen", "Oscar Piastri", "Sebastian Vettel"]);
  });

  it("applies a points sort to the full list when the click happens on page 2", async () => {
    const user = userEvent.setup();
    renderDriverList();

    await user.click(screen.getByRole("button", { name: "Page 2" }));
    await user.click(screen.getByRole("button", { name: "Points" }));

    // Page 2 of a global ascending sort is the three highest totals.
    // Sorting only the rows already on page 2 would leave Piastri (292) here.
    expect(visibleDriverNames()).toEqual(["Max Verstappen", "Sebastian Vettel", "Lewis Hamilton"]);
    expect(screen.getByRole("status")).toHaveTextContent("Page 2 of 2");
  });
});
