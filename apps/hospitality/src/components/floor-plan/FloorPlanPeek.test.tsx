import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { FloorPlanPeek } from "./FloorPlanPeek.js";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts ? `${key}:${JSON.stringify(opts)}` : key,
  }),
}));

const canvasProps = vi.hoisted(() => ({ last: null as null | Record<string, unknown> }));
vi.mock("./FloorPlanCanvas", () => ({
  FloorPlanCanvas: (props: Record<string, unknown>) => {
    canvasProps.last = props;
    return <div data-testid="canvas" />;
  },
}));

const TABLES = [
  { shape: "rectangle", x: 10, y: 20, width: 80, height: 60, rotation: 0 },
  { shape: "circle", x: 200, y: 20, width: 60, height: 60 },
];

describe("FloorPlanPeek", () => {
  it("renders nothing when there are no tables (no empty box)", () => {
    const { container } = render(<FloorPlanPeek tables={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders a read-only canvas with no-op handlers and anonymous tables", async () => {
    render(<FloorPlanPeek tables={TABLES} />);
    await screen.findByTestId("canvas");
    const props = canvasProps.last as {
      readOnly: boolean;
      selectedTableId: null;
      tables: Array<{ name: string }>;
    };
    expect(props.readOnly).toBe(true);
    expect(props.selectedTableId).toBeNull();
    expect(props.tables).toHaveLength(2);
    expect(props.tables.every((t) => t.name === "")).toBe(true);
  });

  it("gives the map an accessible name and a table-count summary, and keeps the canvas out of the tab order", async () => {
    render(<FloorPlanPeek tables={TABLES} />);
    const img = await screen.findByRole("img", { name: "publicBooking.floorPlanLabel" });
    expect(img.querySelector("[inert]")).not.toBeNull();
    expect(screen.getByText('publicBooking.floorPlanSummary:{"count":2}')).toBeInTheDocument();
  });
});
