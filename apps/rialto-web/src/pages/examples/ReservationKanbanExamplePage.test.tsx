import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, vi } from "vitest";
import { render, screen, within, fireEvent } from "@testing-library/react";
import type { ElementType, ReactNode } from "react";
import {
  ReservationKanbanExamplePage,
  KANBAN_CARDS,
  STAGES,
  nextStageId,
  moveCardToNextStage,
  cardsByStage,
  focusTargetAfterMove,
} from "./ReservationKanbanExamplePage.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Behavioral mock of @mattbutlerengineering/rialto.
//
// The real package resolves to an unbuilt dist in the worktree, so — like every
// other app test — we stub it. Stubs are thin passthroughs that preserve the
// semantics assertions depend on (Text honors `as`, Button forwards onClick,
// Badge exposes its text content).
// ---------------------------------------------------------------------------

vi.mock("@mattbutlerengineering/rialto", () => {
  const Text = ({
    as,
    children,
    color,
  }: {
    as?: ElementType;
    children?: ReactNode;
    color?: string;
  }) => {
    const Tag = as ?? "span";
    return <Tag data-color={color}>{children}</Tag>;
  };
  const Button = ({
    children,
    onClick,
    "aria-label": ariaLabel,
  }: {
    children?: ReactNode;
    onClick?: () => void;
    "aria-label"?: string;
  }) => (
    <button type="button" aria-label={ariaLabel} onClick={onClick}>
      {children}
    </button>
  );
  const Badge = ({ children }: { children?: ReactNode }) => (
    <span data-testid="badge">{children}</span>
  );
  const Card = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const Stack = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const Divider = () => <hr />;
  return { Text, Button, Badge, Card, Stack, Divider };
});

// ---------------------------------------------------------------------------
// Pure logic — no components involved
// ---------------------------------------------------------------------------

describe("ReservationKanbanExamplePage — pure helpers", () => {
  it("defines exactly the three lifecycle stages in order", () => {
    expect(STAGES.map((s) => s.id)).toEqual(["pre-arrival", "in-progress", "checkout"]);
  });

  it("provides a fixture spanning all three stages", () => {
    for (const stage of STAGES) {
      expect(cardsByStage(KANBAN_CARDS, stage.id).length).toBeGreaterThan(0);
    }
    expect(new Set(KANBAN_CARDS.map((c) => c.id)).size).toBe(KANBAN_CARDS.length);
  });

  it("nextStageId advances through the pipeline and returns null after the last stage", () => {
    expect(nextStageId("pre-arrival")).toBe("in-progress");
    expect(nextStageId("in-progress")).toBe("checkout");
    expect(nextStageId("checkout")).toBeNull();
  });

  it("moveCardToNextStage returns a new array and advances only the target card", () => {
    const target = KANBAN_CARDS.find((c) => c.stage === "pre-arrival")!;
    const result = moveCardToNextStage(KANBAN_CARDS, target.id);
    expect(result).not.toBe(KANBAN_CARDS);
    expect(result.find((c) => c.id === target.id)?.stage).toBe("in-progress");
    // Everything else is unchanged.
    const others = result.filter((c) => c.id !== target.id);
    const originalOthers = KANBAN_CARDS.filter((c) => c.id !== target.id);
    expect(others).toEqual(originalOthers);
  });

  it("moveCardToNextStage leaves a checkout card unchanged", () => {
    const target = KANBAN_CARDS.find((c) => c.stage === "checkout")!;
    const result = moveCardToNextStage(KANBAN_CARDS, target.id);
    expect(result.find((c) => c.id === target.id)?.stage).toBe("checkout");
  });

  it("focusTargetAfterMove follows the card while it can still advance", () => {
    const target = KANBAN_CARDS.find((c) => c.guest === "Elena Marchetti")!;
    expect(focusTargetAfterMove(KANBAN_CARDS, target.id)).toEqual({
      id: target.id,
      kind: "button",
    });
  });

  it("focusTargetAfterMove lands on the next remaining move button when a card reaches checkout", () => {
    const luca = KANBAN_CARDS.find((c) => c.guest === "Luca Ferreira")!;
    const sophie = KANBAN_CARDS.find((c) => c.guest === "Sophie Laurent")!;
    expect(focusTargetAfterMove(KANBAN_CARDS, luca.id)).toEqual({
      id: sophie.id,
      kind: "button",
    });
  });

  it("focusTargetAfterMove wraps to the first remaining move button after the last unfinished card", () => {
    const tariq = KANBAN_CARDS.find((c) => c.guest === "Tariq Al-Rashid")!;
    const elena = KANBAN_CARDS.find((c) => c.guest === "Elena Marchetti")!;
    expect(focusTargetAfterMove(KANBAN_CARDS, tariq.id)).toEqual({
      id: elena.id,
      kind: "button",
    });
  });

  it("focusTargetAfterMove keeps focus on the arrived card when no move buttons remain", () => {
    const last = KANBAN_CARDS.find((c) => c.guest === "Tariq Al-Rashid")!;
    let almostDone = KANBAN_CARDS;
    for (const card of KANBAN_CARDS) {
      if (card.id === last.id || !nextStageId(card.stage)) continue;
      almostDone = moveCardToNextStage(almostDone, card.id);
      if (card.stage === "pre-arrival") {
        almostDone = moveCardToNextStage(almostDone, card.id);
      }
    }
    expect(almostDone.find((c) => c.id === last.id)?.stage).toBe("in-progress");
    expect(almostDone.filter((c) => nextStageId(c.stage)).map((c) => c.id)).toEqual([last.id]);
    expect(focusTargetAfterMove(almostDone, last.id)).toEqual({
      id: last.id,
      kind: "card",
    });
  });
});

// ---------------------------------------------------------------------------
// Composition — page wiring through behavioral component stubs
// ---------------------------------------------------------------------------

describe("ReservationKanbanExamplePage — composition", () => {
  it("renders the three lifecycle columns", () => {
    render(<ReservationKanbanExamplePage />);
    for (const stage of STAGES) {
      expect(screen.getByLabelText(stage.label)).toBeInTheDocument();
    }
  });

  it("places each fixture card under its starting column", () => {
    render(<ReservationKanbanExamplePage />);
    for (const stage of STAGES) {
      const column = screen.getByLabelText(stage.label);
      for (const card of cardsByStage(KANBAN_CARDS, stage.id)) {
        expect(within(column).getByText(card.guest)).toBeInTheDocument();
      }
    }
  });

  it("column header labels use primary text on the recessed column (axe color-contrast, #7187)", () => {
    render(<ReservationKanbanExamplePage />);
    const label = within(screen.getByLabelText("Pre-Arrival")).getByText("Pre-Arrival");
    expect(label.getAttribute("data-color")).toBe("primary");
  });

  it("moving a card between columns via the click action removes it from the old column and adds it to the next", () => {
    render(<ReservationKanbanExamplePage />);
    const target = KANBAN_CARDS.find((c) => c.stage === "pre-arrival")!;

    const preArrivalColumn = screen.getByLabelText("Pre-Arrival");
    expect(within(preArrivalColumn).getByText(target.guest)).toBeInTheDocument();

    const moveButton = within(preArrivalColumn).getByRole("button", {
      name: `Move to next stage → ${target.guest}`,
    });
    fireEvent.click(moveButton);

    expect(within(preArrivalColumn).queryByText(target.guest)).not.toBeInTheDocument();
    const inProgressColumn = screen.getByLabelText("In Progress");
    expect(within(inProgressColumn).getByText(target.guest)).toBeInTheDocument();
  });

  it("keeps focus on the moved card's next-stage button", () => {
    render(<ReservationKanbanExamplePage />);
    const target = KANBAN_CARDS.find((c) => c.guest === "Elena Marchetti")!;
    const name = `Move to next stage → ${target.guest}`;
    const button = screen.getByRole("button", { name });
    button.focus();
    fireEvent.click(button);

    const moved = within(screen.getByLabelText("In Progress")).getByRole("button", { name });
    expect(moved).toHaveFocus();
  });

  it("moves focus to the next remaining card button when a card reaches the last column", () => {
    render(<ReservationKanbanExamplePage />);
    const luca = KANBAN_CARDS.find((c) => c.guest === "Luca Ferreira")!;
    const sophie = KANBAN_CARDS.find((c) => c.guest === "Sophie Laurent")!;
    fireEvent.click(screen.getByRole("button", { name: `Move to next stage → ${luca.guest}` }));

    expect(
      screen.queryByRole("button", { name: `Move to next stage → ${luca.guest}` })
    ).not.toBeInTheDocument();
    expect(within(screen.getByLabelText("Checkout")).getByText(luca.guest)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: `Move to next stage → ${sophie.guest}` })
    ).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent(`${luca.guest} moved to Checkout`);
  });

  it("moves focus to the arrived card when the last remaining card reaches checkout", () => {
    render(<ReservationKanbanExamplePage />);
    const movable = KANBAN_CARDS.filter((c) => nextStageId(c.stage));
    for (const card of movable) {
      const button = screen.queryByRole("button", {
        name: `Move to next stage → ${card.guest}`,
      });
      if (button) fireEvent.click(button);
      const again = screen.queryByRole("button", {
        name: `Move to next stage → ${card.guest}`,
      });
      if (again) fireEvent.click(again);
    }

    const last = movable[movable.length - 1]!;
    expect(screen.queryByRole("button", { name: /Move to next stage/ })).not.toBeInTheDocument();
    expect(document.activeElement).toHaveAttribute("data-kanban-card", last.id);
    expect(document.activeElement).toHaveAttribute("tabindex", "-1");
  });

  it("paints the checkout card focus ring on :focus so programmatic focus stays visible", () => {
    const css = readFileSync(
      join(__dirname, "ReservationKanbanExamplePage.module.css"),
      "utf8"
    ).replace(/\/\*[\s\S]*?\*\//g, "");
    const focusRule =
      /\.cardTarget:focus(?:-visible)?\s*,\s*\.cardTarget:focus(?:-visible)?\s*\{([^}]*)\}/.exec(
        css
      )?.[1];
    const focusOnly = /\.cardTarget:focus\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    const ring = `${focusRule ?? ""} ${focusOnly}`;
    expect(ring).toContain("var(--rialto-shadow-focus)");
  });

  it("announces the move in a polite live region", () => {
    render(<ReservationKanbanExamplePage />);
    const target = KANBAN_CARDS.find((c) => c.guest === "Elena Marchetti")!;
    fireEvent.click(screen.getByRole("button", { name: `Move to next stage → ${target.guest}` }));
    expect(screen.getByRole("status")).toHaveTextContent(`${target.guest} moved to In Progress`);
  });

  it("the move button's accessible name contains its visible text (WCAG 2.5.3)", () => {
    render(<ReservationKanbanExamplePage />);
    const target = KANBAN_CARDS.find((c) => c.stage === "pre-arrival")!;
    const button = within(screen.getByLabelText("Pre-Arrival")).getByRole("button", {
      name: new RegExp(target.guest),
    });
    expect(button.getAttribute("aria-label")).toContain(button.textContent!.trim());
  });

  it("keeps a space before the inline stage code in the first composition note", () => {
    render(<ReservationKanbanExamplePage />);
    const note = screen.getAllByRole("note", { name: "Composition note" })[0];
    expect(note?.textContent).toContain("its stage");
  });

  it("cards already in the last column have no move action", () => {
    render(<ReservationKanbanExamplePage />);
    const checkoutColumn = screen.getByLabelText("Checkout");
    const target = cardsByStage(KANBAN_CARDS, "checkout")[0]!;
    expect(
      within(checkoutColumn).queryByRole("button", {
        name: `Move to next stage → ${target.guest}`,
      })
    ).not.toBeInTheDocument();
  });
});
