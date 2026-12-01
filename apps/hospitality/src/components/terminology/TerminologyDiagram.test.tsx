import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { TerminologyDiagram } from "./TerminologyDiagram.js";
import { TERM_SCENARIOS } from "../../i18n/terminology-scenarios.js";

const first = TERM_SCENARIOS[0]!;

function scenarioButton(index: number) {
  const group = screen.getByRole("group", { name: /^scenarios$/i });
  return within(group).getAllByRole("button")[index]!;
}

describe("TerminologyDiagram scenarios (#10765)", () => {
  it("shows the full diagram with no scenario picked", () => {
    render(<TerminologyDiagram />);
    expect(screen.getAllByTestId("diagram-edge").every((e) => e.dataset.state === "normal")).toBe(
      true
    );
    expect(screen.getAllByTestId("diagram-node").every((n) => n.dataset.state === "normal")).toBe(
      true
    );
  });

  it("picking a scenario highlights only its arrows, numbered, and dims the rest", async () => {
    const user = userEvent.setup();
    render(<TerminologyDiagram />);
    await user.click(scenarioButton(0));
    expect(scenarioButton(0)).toHaveAttribute("aria-pressed", "true");
    const active = screen
      .getAllByTestId("diagram-edge")
      .filter((e) => e.dataset.state === "active");
    expect(active).toHaveLength(first.steps.length);
    expect(
      screen.getAllByTestId("diagram-edge").filter((e) => e.dataset.state === "dimmed").length
    ).toBeGreaterThan(0);
    expect(screen.getAllByTestId("diagram-step-number").map((n) => n.textContent)).toEqual(
      first.steps.map((_, i) => String(i + 1))
    );
    await user.click(scenarioButton(0));
    expect(screen.queryAllByTestId("diagram-step-number")).toHaveLength(0);
  });

  it("walks a scenario with Next and Back, captioning each step", async () => {
    const user = userEvent.setup();
    render(<TerminologyDiagram />);
    await user.click(scenarioButton(0));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByTestId("diagram-caption")).toHaveTextContent(/1/);
    const edges = () => screen.getAllByTestId("diagram-edge");
    expect(edges().filter((e) => e.dataset.state === "active")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByTestId("diagram-caption")).toHaveTextContent(/2/);
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByTestId("diagram-caption")).toHaveTextContent(/1/);
    expect(screen.getByRole("button", { name: "Back" })).toBeEnabled();
  });

  it("pins a term and shows its definition in the panel", async () => {
    const user = userEvent.setup();
    render(<TerminologyDiagram />);
    const picker = screen.getByRole("group", { name: /^terms$/i });
    await user.click(within(picker).getByRole("button", { name: "Deposit" }));
    expect(screen.getByTestId("diagram-panel")).toHaveTextContent("Deposit");
    const nodes = screen.getAllByTestId("diagram-node");
    expect(nodes.filter((n) => n.dataset.state === "active").length).toBeGreaterThanOrEqual(2);
    expect(nodes.filter((n) => n.dataset.state === "dimmed").length).toBeGreaterThan(0);
  });

  it("has no axe violations with a scenario picked", async () => {
    const user = userEvent.setup();
    const { container } = render(<TerminologyDiagram />);
    await user.click(scenarioButton(1));
    const result = await axe(container, { rules: { "color-contrast": { enabled: false } } });
    expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
