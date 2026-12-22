import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { axe } from "vitest-axe";
import { TerminologyPage } from "./TerminologyPage.js";
import { TERM_GROUPS, TERM_POSITIONS, TERM_RELATIONS } from "../i18n/terminology.js";
import { diagramSize } from "../components/terminology/diagram-geometry.js";
import enUS from "../i18n/catalogs/en-US.json";
import { RESOURCE_IDS, identityForTerm } from "../resource-identity/registry.js";

function renderPage() {
  return render(
    <MemoryRouter>
      <main>
        <TerminologyPage />
      </main>
    </MemoryRouter>
  );
}

const DEFINITIONS = enUS.terminology.definitions as Record<string, string>;
const TERMS = enUS.terminology.terms as Record<string, string>;

describe("TerminologyPage", () => {
  it("renders exactly one h1, Terminology, through PageHeader", () => {
    renderPage();
    const h1s = screen.getAllByRole("heading", { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0]).toHaveTextContent("Terminology");
  });

  it("groups the terms by area, then the diagram", () => {
    renderPage();
    const names = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(names).toEqual([
      "Availability",
      "Your venue",
      "Reservations and guests",
      "Restaurant & hospitality lingo",
      "How the terms fit together",
    ]);
  });

  it("defines every listed term with its definition", () => {
    renderPage();
    const names = screen.getAllByRole("term");
    for (const { id, term } of TERM_GROUPS.flatMap((g) => g.terms)) {
      const name = names.find((n) => n.textContent === term);
      expect(name, id).toBeDefined();
      const definition = name!.nextElementSibling;
      expect(definition, id).toHaveTextContent(DEFINITIONS[id]!);
    }
  });

  it("lists each term once", () => {
    renderPage();
    const count = TERM_GROUPS.flatMap((g) => g.terms).length;
    expect(screen.getAllByRole("term")).toHaveLength(count);
  });

  it("never falls back to a raw catalog key", () => {
    const { container } = renderPage();
    expect(container.textContent).not.toContain("terminology.");
  });

  it("links back to settings", () => {
    renderPage();
    expect(screen.getByRole("link", { name: "Back to settings" })).toHaveAttribute(
      "href",
      "/settings"
    );
  });

  describe("relationship diagram", () => {
    it("draws every node as a term the page defines", () => {
      renderPage();
      const nodes = screen.getAllByTestId("diagram-node").map((n) => n.textContent ?? "");
      const defined = new Set(
        TERM_GROUPS.flatMap((g) => g.terms)
          .filter(({ id }) => DEFINITIONS[id])
          .map(({ id }) => TERMS[id]!.replace(/ /g, ""))
      );
      expect(nodes.length).toBeGreaterThan(0);
      expect(nodes.filter((text) => !defined.has(text.replace(/ /g, "")))).toEqual([]);
    });

    it("is an image with a name, described by the same relationships as a list", () => {
      renderPage();
      const diagram = screen.getByRole("img", { name: /relationship diagram/i });
      const listId = diagram.getAttribute("aria-describedby");
      const list = document.getElementById(listId!);
      expect(list).not.toBeNull();
      expect(within(list!).getAllByRole("listitem")).toHaveLength(TERM_RELATIONS.length);
      expect(list).toHaveTextContent("Venue group has many Venue");
      expect(list).toHaveTextContent("Reservation may require a Deposit (only sometimes)");
    });

    it("gives the full SVG diagram room beside the aside panel without clipping", () => {
      renderPage();
      const pageCss = readFileSync(
        resolve(process.cwd(), "src/pages/TerminologyPage.module.css"),
        "utf8"
      );
      const diagramCss = readFileSync(
        resolve(process.cwd(), "src/components/terminology/TerminologyDiagram.module.css"),
        "utf8"
      );
      const pageRule = pageCss.match(/\.page\s*\{([^}]*)\}/)?.[1] ?? "";
      expect(pageRule).not.toMatch(/max-inline-size:\s*48rem/);
      expect(pageCss).toMatch(
        /\.page\s*>\s*:not\(\.diagramSection\)\s*\{[^}]*max-inline-size:\s*48rem/
      );

      const asideRemMatch = diagramCss.match(/\.aside\s*\{[^}]*flex:\s*0\s+0\s+([\d.]+)rem/);
      expect(asideRemMatch).not.toBeNull();
      const asidePx = Number(asideRemMatch![1]) * 16;
      const svgWidth = diagramSize(Object.values(TERM_POSITIONS)).width;
      const gapPx = 16;

      const sectionRemMatch = pageCss.match(
        /\.diagramSection\s*\{[^}]*max-inline-size:\s*([\d.]+)rem/
      );
      expect(sectionRemMatch).not.toBeNull();
      const sectionMaxPx = Number(sectionRemMatch![1]) * 16;
      expect(sectionMaxPx - asidePx - gapPx).toBeGreaterThanOrEqual(svgWidth);

      const diagramRule = diagramCss.match(/\.diagram\s*\{([^}]*)\}/)?.[1] ?? "";
      expect(diagramRule).toMatch(/container-type:\s*inline-size/);

      const containerMatch = diagramCss.match(/@container\s*\(\s*min-width:\s*([\d.]+)rem\s*\)/);
      expect(containerMatch).not.toBeNull();
      expect(Number(containerMatch![1]) * 16).toBeGreaterThanOrEqual(svgWidth + asidePx + gapPx);

      const section = screen
        .getByRole("heading", { level: 2, name: "How the terms fit together" })
        .closest("section");
      expect(section?.className).toContain("diagramSection");
    });
  });

  it("has no axe violations", async () => {
    const { container } = renderPage();
    const result = await axe(container, { rules: { "color-contrast": { enabled: false } } });
    expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });

  describe("resource identity chips", () => {
    const termChip = (id: string) => {
      const name = screen.getAllByRole("term").find((n) => n.textContent === (TERMS[id] as string));
      return name?.querySelector("[data-resource]") ?? null;
    };

    it("draws each of the 21 resource terms with the chip the registry gives it", () => {
      renderPage();
      expect(RESOURCE_IDS).toHaveLength(21);
      for (const id of RESOURCE_IDS) {
        const chip = termChip(id);
        expect(chip, id).not.toBeNull();
        expect(chip!.getAttribute("data-resource"), id).toBe(id);
        expect(chip!.getAttribute("data-identity"), id).toBe(identityForTerm(id)!.slot);
      }
    });

    it("draws no chip beside a term that is not a resource", () => {
      renderPage();
      const others = TERM_GROUPS.flatMap((g) => g.terms).filter(({ id }) => !identityForTerm(id));
      expect(others.length).toBeGreaterThan(0);
      for (const { id } of others) {
        expect(termChip(id), id).toBeNull();
      }
    });

    it("gives each diagram node the same slot as its list entry", () => {
      renderPage();
      const nodes = screen.getAllByTestId("diagram-node");
      const chipped = nodes.filter((node) => node.querySelector("[data-resource]"));
      // 20 resource nodes; the one action node (pause) draws nothing.
      expect(chipped).toHaveLength(nodes.length - 1);
      expect(nodes.filter((node) => !node.querySelector("[data-resource]"))).toHaveLength(1);
      for (const node of chipped) {
        const chip = node.querySelector("[data-resource]")!;
        const id = chip.getAttribute("data-resource")!;
        expect(node.getAttribute("data-identity")).toBe(identityForTerm(id)!.slot);
        expect(chip.getAttribute("data-identity")).toBe(
          termChip(id)!.getAttribute("data-identity")
        );
      }
    });
  });
});
