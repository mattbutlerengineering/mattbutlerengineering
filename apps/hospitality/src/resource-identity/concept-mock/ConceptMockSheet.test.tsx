import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { RouterProvider, createMemoryRouter } from "react-router";
import { ConceptMockSheet } from "./ConceptMockSheet.js";
import { identitySheetRoutes } from "../identity-sheet-route.js";

// Written after the sheet, which is a mock for the Owner to look at: these pin its shape, not a
// behaviour driven out test-first.
describe("ConceptMockSheet", () => {
  it("draws four concepts in three directions at four sizes, in both themes", () => {
    const { container } = render(<ConceptMockSheet />);
    const panels = [...container.querySelectorAll("section[data-theme]")];
    expect(panels.map((p) => p.getAttribute("data-theme"))).toEqual(["light", "dark"]);
    for (const panel of panels) {
      // 144 enlarged, 32, 24, 20 and the 20px beside a label.
      expect(panel.querySelectorAll("svg[data-mock-concept]")).toHaveLength(4 * 3 * 5);
      for (const direction of ["sticker", "blocks", "riso"]) {
        expect(panel.querySelectorAll(`svg[data-mock-direction="${direction}"]`)).toHaveLength(20);
      }
    }
  });

  it("holds no literal colour: a drawing names tones, never a fill or stroke value", () => {
    const { container } = render(<ConceptMockSheet />);
    for (const el of container.querySelectorAll("svg[data-mock-concept] *")) {
      for (const attr of ["fill", "stroke"]) {
        expect(["none", null]).toContain(el.getAttribute(attr));
      }
    }
  });

  it("gives all twelve drawings a different silhouette", () => {
    const { container } = render(<ConceptMockSheet />);
    const light = container.querySelector("section[data-theme='light']");
    const drawings = [...(light?.querySelectorAll("svg[data-mock-concept] > g:last-child") ?? [])]
      .filter((_, i) => i % 5 === 0)
      .map((g) => g.innerHTML);
    expect(drawings).toHaveLength(12);
    expect(new Set(drawings).size).toBe(12);
  });
});

describe("the dev-only concept sheet route", () => {
  it("renders at /dev/icon-sheet", async () => {
    const router = createMemoryRouter(identitySheetRoutes(), {
      initialEntries: ["/dev/icon-sheet"],
    });
    render(<RouterProvider router={router} />);
    expect(
      await screen.findByRole("heading", { name: /concept sticker directions/i })
    ).toBeDefined();
  });

  it("stays behind the same import.meta.env.DEV gate as the identity sheet", () => {
    const main = readFileSync(join(process.cwd(), "src/main.tsx"), "utf-8");
    expect(main).toMatch(/import\.meta\.env\.DEV\s*\?\s*identitySheetRoutes\(\)\s*:\s*\[\]/);
  });
});
