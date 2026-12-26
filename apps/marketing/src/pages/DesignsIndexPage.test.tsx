import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { DesignsIndexPage } from "./DesignsIndexPage.js";
import type { DesignDoc } from "../data/design-doc.js";

const designs = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock("../data/designs.js", () => ({
  get DESIGNS() {
    return designs.list;
  },
}));

const FIXTURE: DesignDoc = {
  slug: "fixture-design",
  title: "Fixture design",
  summary: "A fixture summary.",
  source: null,
  origin: "fixture",
  sections: [],
};

const renderPage = () =>
  render(
    <MemoryRouter>
      <DesignsIndexPage />
    </MemoryRouter>
  );

describe("DesignsIndexPage", () => {
  beforeEach(() => {
    designs.list = [];
  });

  it("says plainly that nothing is published when the folder is empty", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Designs" })).toBeInTheDocument();
    expect(screen.getByText("No designs are published yet.")).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("links each published design to its page with its summary", () => {
    designs.list = [FIXTURE];
    renderPage();
    expect(screen.getByRole("link", { name: "Fixture design" })).toHaveAttribute(
      "href",
      "/designs/fixture-design"
    );
    expect(screen.getByText("A fixture summary.")).toBeInTheDocument();
    expect(screen.queryByText("No designs are published yet.")).not.toBeInTheDocument();
  });
});
