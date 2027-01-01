import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { Card } from "./Card";

describe("Card", () => {
  describe("rendering", () => {
    it("renders children", () => {
      render(<Card>Card content</Card>);
      expect(screen.getByText("Card content")).toBeInTheDocument();
    });

    it("renders title when provided", () => {
      render(<Card title="Session Data" />);
      expect(screen.getByText("Session Data")).toBeInTheDocument();
    });

    it("renders subtitle when provided", () => {
      render(<Card title="Title" subtitle="Subtitle text" />);
      expect(screen.getByText("Subtitle text")).toBeInTheDocument();
    });

    it("renders both title and subtitle together", () => {
      render(<Card title="T" subtitle="S" />);
      expect(screen.getByText("T")).toBeInTheDocument();
      expect(screen.getByText("S")).toBeInTheDocument();
    });

    it("does not render header when no title or subtitle", () => {
      const { container } = render(<Card>Body</Card>);
      expect(container.querySelector('[class*="header"]')).not.toBeInTheDocument();
    });
  });

  describe("heading semantics", () => {
    it("renders the title as an h3 by default", () => {
      render(<Card title="Session Data" />);
      expect(screen.getByRole("heading", { level: 3, name: "Session Data" })).toBeInTheDocument();
    });

    it("renders the title at the level given by headingLevel", () => {
      render(<Card title="Session Data" headingLevel={2} />);
      expect(screen.getByRole("heading", { level: 2, name: "Session Data" })).toBeInTheDocument();
      expect(screen.queryByRole("heading", { level: 3 })).not.toBeInTheDocument();
    });
  });

  describe("variants", () => {
    it("defaults to elevated variant", () => {
      const { container } = render(<Card>Elevated</Card>);
      const el = container.firstElementChild;
      expect(el?.className).toMatch(/card/);
    });

    it("applies glass variant class", () => {
      const { container } = render(<Card variant="glass">Glass</Card>);
      expect(container.firstElementChild?.className).toMatch(/glass/);
    });

    it("applies flat variant class", () => {
      const { container } = render(<Card variant="flat">Flat</Card>);
      expect(container.firstElementChild?.className).toMatch(/flat/);
    });
  });

  describe("movement on hover (ADR-097)", () => {
    const css = readFileSync(join(__dirname, "Card.module.css"), "utf8");

    it("is styled only for a card marked interactive", () => {
      const hovered = [...css.matchAll(/^\s*([^\s{}][^{}]*:hover)\s*\{/gm)].map(([, s]) => s);
      expect(new Set(hovered)).toEqual(new Set([".interactive:hover"]));
    });

    it("is off unless the card is clickable or tilts", () => {
      const classOf = (card: React.ReactElement) =>
        render(card).container.firstElementChild?.className ?? "";
      expect(classOf(<Card>Still</Card>)).not.toContain("interactive");
      expect(classOf(<Card interactive>Clickable</Card>)).toContain("interactive");
      expect(classOf(<Card tilt>Tilts</Card>)).toContain("interactive");
    });
  });

  describe("tilt prop", () => {
    it("does not set data-tilt when tilt is false (default)", () => {
      const { container } = render(<Card>No tilt</Card>);
      expect(container.firstElementChild).not.toHaveAttribute("data-tilt");
    });

    it("sets data-tilt when tilt is true and variant is elevated", () => {
      const { container } = render(<Card tilt>Tilt</Card>);
      expect(container.firstElementChild).toHaveAttribute("data-tilt");
    });

    it("does not set data-tilt for glass variant even with tilt=true", () => {
      const { container } = render(
        <Card tilt variant="glass">
          No tilt glass
        </Card>
      );
      expect(container.firstElementChild).not.toHaveAttribute("data-tilt");
    });
  });

  describe("className and ref", () => {
    it("forwards additional className", () => {
      const { container } = render(<Card className="custom-card">Card</Card>);
      expect(container.firstElementChild?.className).toMatch(/custom-card/);
    });

    it("forwards ref to the div element", () => {
      const ref = { current: null as HTMLDivElement | null };
      render(<Card ref={ref}>Ref</Card>);
      expect(ref.current).toBeInstanceOf(HTMLDivElement);
    });
  });

  describe("slots", () => {
    it("renders multiple children correctly", () => {
      render(
        <Card>
          <p>First</p>
          <p>Second</p>
        </Card>
      );
      expect(screen.getByText("First")).toBeInTheDocument();
      expect(screen.getByText("Second")).toBeInTheDocument();
    });
  });

  describe("tilt with flat variant", () => {
    it("sets data-tilt when tilt is true and variant is flat", () => {
      const { container } = render(
        <Card tilt variant="flat">
          Tilt flat
        </Card>
      );
      expect(container.firstElementChild).toHaveAttribute("data-tilt");
    });
  });

  describe("title only (no subtitle)", () => {
    it("renders header with only a title and no subtitle element", () => {
      const { container } = render(<Card title="Only title" />);
      expect(container.querySelector('[class*="title"]')).toBeInTheDocument();
      expect(container.querySelector('[class*="subtitle"]')).not.toBeInTheDocument();
    });
  });

  describe("subtitle only (no title)", () => {
    it("renders header when only subtitle is provided", () => {
      const { container } = render(<Card subtitle="Only subtitle" />);
      expect(container.querySelector('[class*="header"]')).toBeInTheDocument();
      expect(container.querySelector('[class*="subtitle"]')).toBeInTheDocument();
    });
  });

  describe("resource identity", () => {
    it("sets data-identity on its element when given an identity", () => {
      render(<Card identity="place-3">Plan</Card>);
      expect(screen.getByText("Plan")).toHaveAttribute("data-identity", "place-3");
    });

    it("sets no data-identity without the prop, so it inherits the page scope", () => {
      render(<Card>Plain</Card>);
      expect(screen.getByText("Plain")).not.toHaveAttribute("data-identity");
    });

    it("accepts none, the neutral reset", () => {
      render(<Card identity="none">Preview</Card>);
      expect(screen.getByText("Preview")).toHaveAttribute("data-identity", "none");
    });
  });

  describe("identity edge", () => {
    const css = readFileSync(join(__dirname, "Card.module.css"), "utf8");
    const edge = (selector: string): string =>
      new RegExp(`[^{}]*${selector.replace(/[.:]/g, "\\$&")}[^{}]*\\{([^}]*)\\}`).exec(css)?.[1] ??
      "";

    it("draws a 4px inline-start edge from the identity edge token on a pseudo-element", () => {
      const rule = edge(".card::before");
      expect(rule).toContain("var(--rialto-identity-edge");
      expect(rule).toContain("inline-size: 4px");
      expect(rule).toContain("inset-inline-start: 0");
      expect(rule).toContain("position: absolute");
    });

    it("draws the same edge on the glass variant, which positions itself to hold it", () => {
      const rule = edge(".glass::before");
      expect(rule).toContain("var(--rialto-identity-edge");
      expect(rule).toContain("inline-size: 4px");
      expect(rule).toContain("position: absolute");
      expect(/\.glass\s*\{([^}]*)\}/.exec(css)?.[1]).toContain("position: relative");
    });

    it("keeps the edge visible under forced colors in a system color, only when an identity is set", () => {
      // Forced colors replaces a painted background with Canvas, hiding the strip. A mask built from
      // the identity token keeps the strip's presence (token set) and paints it in CanvasText.
      const forced = /@media \(forced-colors: active\)\s*\{([\s\S]*?\n\})/g;
      const blocks = [...css.matchAll(forced)].map((m) => m[1] ?? "").join("\n");
      for (const sel of [".card::before", ".flat::before", ".glass::before"]) {
        expect(blocks, sel).toContain(sel);
      }
      expect(blocks).toMatch(/background:\s*CanvasText/);
      expect(blocks).toMatch(
        /mask:\s*linear-gradient\(var\(--rialto-identity-edge,\s*transparent\)/
      );
    });

    it("causes no layout shift: no border, padding or margin carries the edge (radius only)", () => {
      for (const sel of [".card::before", ".flat::before", ".glass::before"]) {
        const rule = edge(sel);
        expect(rule, sel).not.toMatch(
          /(?:^|[\s;])(?:border(?!-[a-z-]*radius)|padding|margin)[a-z-]*:/
        );
      }
    });
  });
});
