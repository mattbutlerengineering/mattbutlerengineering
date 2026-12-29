import { createRef } from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { vi } from "vitest";
import { Table } from "./Table";

type Driver = {
  name: string;
  team: string;
  points: number;
};

const columns = [
  { key: "name", header: "Driver", sortable: true },
  { key: "team", header: "Team" },
  { key: "points", header: "Points", sortable: true, align: "right" as const },
];

const data: Driver[] = [
  { name: "Hamilton", team: "Mercedes", points: 347 },
  { name: "Verstappen", team: "Red Bull", points: 395 },
  { name: "Leclerc", team: "Ferrari", points: 308 },
];

describe("Table", () => {
  describe("rendering", () => {
    it("renders a table element", () => {
      render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
      expect(screen.getByRole("table")).toBeInTheDocument();
    });

    it("renders all column headers", () => {
      render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
      expect(screen.getByRole("columnheader", { name: "Driver" })).toBeInTheDocument();
      expect(screen.getByRole("columnheader", { name: "Team" })).toBeInTheDocument();
      expect(screen.getByRole("columnheader", { name: "Points" })).toBeInTheDocument();
    });

    it("renders all data rows", () => {
      render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
      expect(screen.getAllByRole("row")).toHaveLength(data.length + 1); // +1 for header row
    });

    it("renders row cell content", () => {
      render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
      expect(screen.getByText("Hamilton")).toBeInTheDocument();
      expect(screen.getByText("Mercedes")).toBeInTheDocument();
      expect(screen.getByText("347")).toBeInTheDocument();
    });

    it("renders emptyMessage when data is empty", () => {
      render(
        <Table
          columns={columns}
          data={[]}
          rowKey={(r) => (r as Driver).name}
          emptyMessage="No drivers"
        />
      );
      expect(screen.getByText("No drivers")).toBeInTheDocument();
    });

    it("renders default empty message when data is empty and no emptyMessage", () => {
      render(<Table columns={columns} data={[]} rowKey={(r) => (r as Driver).name} />);
      expect(screen.getByText("No data")).toBeInTheDocument();
    });

    it("uses ariaLabel as the accessible name for a column with a visually empty header", () => {
      const columnsWithActions = [...columns, { key: "actions", header: "", ariaLabel: "Actions" }];
      render(<Table columns={columnsWithActions} data={data} rowKey={(r) => r.name} />);
      expect(screen.getByRole("columnheader", { name: "Actions" })).toBeInTheDocument();
    });

    it("gives a visually empty header discernible text (axe empty-table-header)", async () => {
      const columnsWithActions = [...columns, { key: "actions", header: "", ariaLabel: "Actions" }];
      const { container } = render(
        <Table columns={columnsWithActions} data={data} rowKey={(r) => r.name} />
      );
      const results = await axe(container, {
        rules: { "color-contrast": { enabled: false } },
      });
      expect(results.violations.map((v) => v.id)).not.toContain("empty-table-header");
    });

    it("renders a visible native caption that names the table", () => {
      render(
        <Table
          columns={columns}
          data={data}
          rowKey={(r) => r.name}
          caption="Upcoming reservations"
        />
      );
      const table = screen.getByRole("table", { name: "Upcoming reservations" });
      const caption = table.querySelector("caption");
      expect(caption).toBeInTheDocument();
      expect(caption).toHaveTextContent("Upcoming reservations");
      expect(caption?.className).toMatch(/caption/);
      expect(caption?.className).not.toMatch(/srOnly/);
    });

    it("visually hides caption with srOnly while keeping the accessible table name", () => {
      render(
        <Table
          columns={columns}
          data={data}
          rowKey={(r) => r.name}
          caption="Upcoming reservations"
          captionHidden
        />
      );
      const table = screen.getByRole("table", { name: "Upcoming reservations" });
      const caption = table.querySelector("caption");
      expect(caption).toBeInTheDocument();
      expect(caption?.className).toMatch(/srOnly/);
    });

    it("names the table with aria-label without rendering a caption", () => {
      render(
        <Table columns={columns} data={data} rowKey={(r) => r.name} aria-label="Daily covers" />
      );
      const table = screen.getByRole("table", { name: "Daily covers" });
      expect(table.querySelector("caption")).toBeNull();
    });

    it("names the table with aria-labelledby referencing an external heading", () => {
      render(
        <>
          <h2 id="drivers-heading">Championship standings</h2>
          <Table
            columns={columns}
            data={data}
            rowKey={(r) => r.name}
            aria-labelledby="drivers-heading"
          />
        </>
      );
      const table = screen.getByRole("table", { name: "Championship standings" });
      expect(table).toHaveAttribute("aria-labelledby", "drivers-heading");
    });
  });

  describe("custom render", () => {
    it("uses custom render function for cell", () => {
      const columnsWithRender = [
        ...columns,
        {
          key: "badge",
          header: "Status",
          render: (_row: Driver) => <span>Active</span>,
        },
      ];
      render(<Table columns={columnsWithRender} data={data} rowKey={(r) => r.name} />);
      // Three rows × one badge each
      expect(screen.getAllByText("Active")).toHaveLength(3);
    });
  });

  describe("sorting", () => {
    it("sorts by column on header click (asc first)", async () => {
      const user = userEvent.setup();
      render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
      await user.click(screen.getByRole("button", { name: /Driver/ }));

      const rows = screen.getAllByRole("row").slice(1); // skip header
      const firstCell = rows[0]?.querySelector("td");
      expect(firstCell?.textContent).toBe("Hamilton");
    });

    it("reverses sort on second click (desc)", async () => {
      const user = userEvent.setup();
      render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
      const button = screen.getByRole("button", { name: /Driver/ });
      await user.click(button);
      await user.click(button);

      const rows = screen.getAllByRole("row").slice(1);
      const firstCell = rows[0]?.querySelector("td");
      expect(firstCell?.textContent).toBe("Verstappen");
    });

    it("sorts numeric columns correctly (asc)", async () => {
      const user = userEvent.setup();
      render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
      await user.click(screen.getByRole("button", { name: /Points/ }));

      const rows = screen.getAllByRole("row").slice(1);
      const firstCell = rows[0]?.querySelectorAll("td")[2];
      expect(firstCell?.textContent).toBe("308");
    });

    it("sets aria-sort=ascending on sorted column", async () => {
      const user = userEvent.setup();
      render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
      await user.click(screen.getByRole("button", { name: /Driver/ }));
      expect(screen.getByRole("columnheader", { name: /Driver/ })).toHaveAttribute(
        "aria-sort",
        "ascending"
      );
    });

    it("sets aria-sort=descending after second click", async () => {
      const user = userEvent.setup();
      render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
      const header = screen.getByRole("columnheader", { name: /Driver/ });
      const button = screen.getByRole("button", { name: /Driver/ });
      await user.click(button);
      await user.click(button);
      expect(header).toHaveAttribute("aria-sort", "descending");
    });

    it("sets aria-sort=none on unsorted sortable column", () => {
      render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
      // Neither column is sorted yet — sortable columns should have aria-sort=none
      expect(screen.getByRole("columnheader", { name: /Driver/ })).toHaveAttribute(
        "aria-sort",
        "none"
      );
    });

    it("non-sortable column does not have aria-sort", () => {
      render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
      expect(screen.getByRole("columnheader", { name: "Team" })).not.toHaveAttribute("aria-sort");
    });

    it("activates sort via keyboard Enter on sortable header", async () => {
      const user = userEvent.setup();
      render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
      const header = screen.getByRole("columnheader", { name: /Driver/ });
      const button = screen.getByRole("button", { name: /Driver/ });
      button.focus();
      await user.keyboard("{Enter}");
      expect(header).toHaveAttribute("aria-sort", "ascending");
    });

    it("renders a nested button for a sortable column header, leaving the th non-interactive", () => {
      render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
      const header = screen.getByRole("columnheader", { name: /Driver/ });
      const button = screen.getByRole("button", { name: /Driver/ });

      expect(header).toContainElement(button);
      expect(button.tagName).toBe("BUTTON");
      expect(button).toHaveAttribute("type", "button");
      expect(header).not.toHaveAttribute("tabIndex");
      expect(header).not.toHaveAttribute("onclick");
    });

    it("does not render a button for a non-sortable column header", () => {
      render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
      const header = screen.getByRole("columnheader", { name: "Team" });
      expect(header.querySelector("button")).not.toBeInTheDocument();
      expect(header).not.toHaveAttribute("tabIndex");
    });

    it("cycles sort direction via aria-sort on the parent th when the button is clicked", async () => {
      const user = userEvent.setup();
      render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
      const header = screen.getByRole("columnheader", { name: /Driver/ });
      const button = screen.getByRole("button", { name: /Driver/ });

      expect(header).toHaveAttribute("aria-sort", "none");
      await user.click(button);
      expect(header).toHaveAttribute("aria-sort", "ascending");
      await user.click(button);
      expect(header).toHaveAttribute("aria-sort", "descending");
    });

    it("cycles sort direction via aria-sort on the parent th using keyboard Enter and Space after tabbing to the button", async () => {
      const user = userEvent.setup();
      render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
      const header = screen.getByRole("columnheader", { name: /Driver/ });
      const button = screen.getByRole("button", { name: /Driver/ });

      expect(header).toHaveAttribute("aria-sort", "none");

      await user.tab();
      expect(button).toHaveFocus();
      await user.keyboard("{Enter}");
      expect(header).toHaveAttribute("aria-sort", "ascending");

      await user.keyboard(" ");
      expect(header).toHaveAttribute("aria-sort", "descending");
    });

    it("does not reorder a page when manualSort is set", async () => {
      const user = userEvent.setup();
      const onSortChange = vi.fn();
      // Deliberately not in points order. A table that sorts its own rows
      // would put Leclerc (308) first after the header click.
      const page = [
        { name: "Sainz", team: "Williams", points: 1165 },
        { name: "Leclerc", team: "Ferrari", points: 308 },
      ];
      render(
        <Table
          columns={columns}
          data={page}
          rowKey={(r) => r.name}
          manualSort
          sort={null}
          onSortChange={onSortChange}
        />
      );

      await user.click(screen.getByRole("button", { name: /Points/ }));

      const rows = screen.getAllByRole("row").slice(1);
      expect(rows[0]?.querySelector("td")?.textContent).toBe("Sainz");
      expect(rows[1]?.querySelector("td")?.textContent).toBe("Leclerc");
      expect(onSortChange).toHaveBeenCalledWith({ key: "points", direction: "asc" });
      expect(screen.getByRole("columnheader", { name: /Points/ })).toHaveAttribute(
        "aria-sort",
        "none"
      );
    });

    it("reflects a controlled sort and reports the next direction without reordering", async () => {
      const user = userEvent.setup();
      const onSortChange = vi.fn();
      const page = [
        { name: "Sainz", team: "Williams", points: 1165 },
        { name: "Leclerc", team: "Ferrari", points: 308 },
      ];
      render(
        <Table
          columns={columns}
          data={page}
          rowKey={(r) => r.name}
          manualSort
          sort={{ key: "points", direction: "asc" }}
          onSortChange={onSortChange}
        />
      );

      expect(screen.getAllByRole("row").slice(1)[0]?.querySelector("td")?.textContent).toBe(
        "Sainz"
      );
      expect(screen.getByRole("columnheader", { name: /Points/ })).toHaveAttribute(
        "aria-sort",
        "ascending"
      );

      await user.click(screen.getByRole("button", { name: /Points/ }));

      expect(onSortChange).toHaveBeenCalledWith({ key: "points", direction: "desc" });
      expect(screen.getAllByRole("row").slice(1)[0]?.querySelector("td")?.textContent).toBe(
        "Sainz"
      );
    });
  });

  describe("density", () => {
    it("applies compact density class", () => {
      const { container } = render(
        <Table columns={columns} data={data} rowKey={(r) => r.name} density="compact" />
      );
      expect(container.querySelector("table")?.className).toMatch(/compact/);
    });

    it("applies spacious density class", () => {
      const { container } = render(
        <Table columns={columns} data={data} rowKey={(r) => r.name} density="spacious" />
      );
      expect(container.querySelector("table")?.className).toMatch(/spacious/);
    });
  });

  describe("striped", () => {
    it("applies striped class to tbody when striped=true", () => {
      const { container } = render(
        <Table columns={columns} data={data} rowKey={(r) => r.name} striped />
      );
      expect(container.querySelector("tbody")?.className).toMatch(/striped/);
    });

    it("does not apply striped class by default", () => {
      const { container } = render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
      expect(container.querySelector("tbody")?.className ?? "").not.toMatch(/striped/);
    });
  });

  describe("ref forwarding", () => {
    it("forwards ref to the wrapper div", () => {
      const ref = { current: null as HTMLDivElement | null };
      render(<Table ref={ref} columns={columns} data={data} rowKey={(r) => r.name} />);
      expect(ref.current).toBeInstanceOf(HTMLDivElement);
    });
  });
});

describe("Table horizontal scroll region", () => {
  let notifyResize: () => void = () => {};

  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          notifyResize = () => callback([], this as unknown as ResizeObserver);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const setWidths = (el: HTMLElement, scrollWidth: number, clientWidth: number) => {
    Object.defineProperty(el, "scrollWidth", { configurable: true, value: scrollWidth });
    Object.defineProperty(el, "clientWidth", { configurable: true, value: clientWidth });
  };

  const renderTable = () => {
    const view = render(<Table columns={columns} data={data} rowKey={(r) => r.name} />);
    return view.container.firstElementChild as HTMLElement;
  };

  it("is not a tab stop while the table fits", () => {
    const wrapper = renderTable();
    setWidths(wrapper, 300, 300);
    act(() => notifyResize());
    expect(wrapper).not.toHaveAttribute("tabindex");
    expect(wrapper).not.toHaveAttribute("role");
  });

  it("becomes a focusable, labelled group once it overflows, so keyboard users can scroll it", () => {
    const wrapper = renderTable();
    setWidths(wrapper, 520, 280);
    act(() => notifyResize());
    expect(wrapper).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("group", { name: "Scrollable content" })).toBe(wrapper);
    // A group, not a region: several tables on a page must not each add a page landmark.
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("stops being a tab stop when it no longer overflows", () => {
    const wrapper = renderTable();
    setWidths(wrapper, 520, 280);
    act(() => notifyResize());
    setWidths(wrapper, 280, 280);
    act(() => notifyResize());
    expect(wrapper).not.toHaveAttribute("tabindex");
  });

  it("still forwards its ref to the wrapper", () => {
    const ref = createRef<HTMLDivElement>();
    const { container } = render(
      <Table ref={ref} columns={columns} data={data} rowKey={(r) => r.name} />
    );
    expect(ref.current).toBe(container.firstElementChild);
  });

  it("renders without ResizeObserver (server render, old browsers)", () => {
    vi.unstubAllGlobals();
    vi.stubGlobal("ResizeObserver", undefined);
    expect(() => renderTable()).not.toThrow();
  });
});

describe("Table sorting text cells by value (#14767)", () => {
  it("puts 9 before 10, and blanks last both ways", async () => {
    const user = userEvent.setup();
    const parties = ["10", "", "9"].map((size, i) => ({ id: String(i), size }));
    render(
      <Table
        columns={[{ key: "size", header: "Party", sortable: true }]}
        data={parties}
        rowKey={(row) => row.id}
      />
    );
    const sizes = () =>
      screen
        .getAllByRole("row")
        .slice(1)
        .map((row) => row.textContent);
    await user.click(screen.getByRole("button", { name: /Party/ }));
    expect(sizes()).toEqual(["9", "10", ""]);
    await user.click(screen.getByRole("button", { name: /Party/ }));
    expect(sizes()).toEqual(["10", "9", ""]);
  });
});
