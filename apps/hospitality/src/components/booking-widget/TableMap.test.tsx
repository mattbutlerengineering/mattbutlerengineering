import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { PublicTableMapTable } from "@mbe/api-client";
import { TableMap } from "./TableMap.js";

vi.mock("@mattbutlerengineering/rialto", () => ({
  Text: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
  Skeleton: () => <div data-testid="map-skeleton" />,
  SkeletonGroup: ({ children }: { children: React.ReactNode }) => (
    <div role="status">{children}</div>
  ),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
// Never resolves: the map stays in its loading state.
vi.mock("../floor-plan/FloorPlanCanvas", () => new Promise(() => {}));

const table: PublicTableMapTable = {
  id: "t1",
  name: "Window 1",
  shapeMetadata: { x: 100, y: 100, width: 80, height: 80, shape: "square" },
  capacity: 4,
  features: [],
  upgradeFeeCents: null,
  minimumSpendCents: null,
  available: true,
};

describe("TableMap", () => {
  it("holds the map's space while the canvas loads (#15298)", () => {
    render(<TableMap tables={[table]} fits={() => true} onChoose={vi.fn()} />);
    expect(screen.getByRole("status")).toContainElement(screen.getAllByTestId("map-skeleton")[0]!);
  });
});
