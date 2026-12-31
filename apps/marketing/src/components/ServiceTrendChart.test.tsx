import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { ServiceTrendChart } from "./ServiceTrendChart.js";
import { normalizeHealthTrends } from "../data/ai-health-trends.js";

type Scores = Readonly<Record<string, number | null>>;

function renderChart(services: Readonly<Record<string, Scores>>) {
  const { mutationScore } = normalizeHealthTrends({
    mutationScore: {
      services: Object.entries(services).map(([label, scores]) => ({
        label,
        points: Object.entries(scores).map(([date, value]) => ({ date, value, note: null })),
      })),
    },
  });
  return render(
    <ServiceTrendChart
      series={mutationScore}
      min={0}
      max={100}
      formatValue={(value) => `${value}%`}
      caption="Mutation score by service"
      testId="scores"
    />
  );
}

const WEEKLY = {
  reservations: { "2026-12-07": 92, "2026-12-15": 94, "2026-12-21": 89 },
  users: { "2026-12-07": 98, "2026-12-15": 98, "2026-12-21": 98 },
};

describe("ServiceTrendChart", () => {
  it("draws one line per weekly-measured service, each with its own dash", () => {
    renderChart(WEEKLY);
    const lines = screen.getAllByTestId("service-line");
    expect(lines).toHaveLength(2);
    expect(new Set(lines.map((line) => line.getAttribute("stroke-dasharray"))).size).toBe(2);
  });

  it("marks each service's scores with its own shape, so a lone one can be told apart", () => {
    renderChart({ reservations: { "2026-12-15": 94 }, users: { "2026-12-15": 98 } });
    const [reservations, users] = screen.getAllByTestId("service-dot");
    expect(reservations?.tagName).not.toBe(users?.tagName);
  });

  it("breaks a line at a run with no score, and at a missed run", () => {
    renderChart({
      reservations: {
        "2026-11-02": 90,
        "2026-11-09": 91,
        "2026-11-16": null,
        "2026-11-23": 92,
        "2026-11-30": 93,
        // Two weeks on: the run between never happened.
        "2026-12-14": 94,
        "2026-12-21": 95,
      },
    });
    expect(screen.getAllByTestId("service-line")).toHaveLength(3);
    expect(screen.getAllByTestId("service-dot")).toHaveLength(6);
  });

  it("states every service's latest score, its change and its missing runs", () => {
    renderChart({
      agent: { "2026-12-15": null, "2026-12-21": null },
      reservations: { "2026-12-15": 94, "2026-12-21": 89 },
      users: { "2026-12-15": 98, "2026-12-21": null },
    });
    const rows = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "agent: no score yet.",
      "reservations: 89% on 2026-12-21, down from 94% on 2026-12-15.",
      "users: 98% on 2026-12-15. 1 of 2 runs has no score.",
    ]);
  });

  it("covers every service in the table, with a missing score named as missing", () => {
    renderChart({
      reservations: { "2026-12-15": null, "2026-12-21": 89 },
      users: WEEKLY.users,
    });
    const table = screen.getByRole("table", { name: "Mutation score by service" });
    expect(within(table).getByRole("columnheader", { name: "reservations" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "users" })).toBeInTheDocument();
    const cells = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) => [...row.children].map((cell) => cell.textContent));
    expect(cells).toEqual([
      ["2026-12-07", "No score", "98%"],
      ["2026-12-15", "No score", "98%"],
      ["2026-12-21", "89%", "98%"],
    ]);
  });

  it("says there is no history when no service has a series", () => {
    renderChart({});
    expect(screen.getByTestId("scores")).toHaveTextContent(
      "Mutation score by service: no history yet."
    );
  });
});
