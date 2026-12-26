import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, it, expect, vi } from "vitest";
import { DesignPage } from "./DesignPage.js";
import { parseDesignDoc } from "../data/design-doc.js";

vi.mock("../data/designs.js", async () => {
  const { parseDesignDoc: parse } = await import("../data/design-doc.js");
  const raw = (front: string) => `---
title: Fixture design
summary: A fixture summary.
${front}
---

## Problem

The problem. <img src="x" onerror="alert(1)"> <script>alert(2)</script>

## Approach

The approach.

## Decisions

- **Chose A.** Rejected B.

## Acceptance criteria

- It works. [bad](javascript:alert(3))
`;
  return {
    DESIGNS: [
      parse("in-repo", raw("source: docs/features/x/architecture.md")),
      parse("outside", raw("origin: another repository")),
    ],
  };
});

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/designs/:slug" element={<DesignPage />} />
      </Routes>
    </MemoryRouter>
  );

describe("DesignPage", () => {
  it("shows title, summary and the four sections in order", () => {
    renderAt("/designs/in-repo");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Fixture design");
    expect(screen.getByText("A fixture summary.")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Problem",
      "Approach",
      "Decisions",
      "Acceptance criteria",
    ]);
    expect(screen.getByText("Chose A.")).toBeInTheDocument();
  });

  it("never turns raw HTML or a javascript: link into markup", () => {
    const { container } = renderAt("/designs/in-repo");
    expect(container.querySelector("img, script")).toBeNull();
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
    expect(container.textContent).toContain("<script>alert(2)</script>");
  });

  it("links an in-repo source to GitHub and names an outside origin", () => {
    const { unmount } = renderAt("/designs/in-repo");
    expect(screen.getByRole("link", { name: "docs/features/x/architecture.md" })).toHaveAttribute(
      "href",
      "https://github.com/mattbutlerengineering/mattbutlerengineering/blob/main/docs/features/x/architecture.md"
    );
    unmount();
    renderAt("/designs/outside");
    expect(screen.getByText(/another repository/)).toBeInTheDocument();
  });

  it("renders the not-found page for an unpublished name", () => {
    renderAt("/designs/nope");
    expect(screen.queryByText("Fixture design")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
  });

  it("parses the fixture shape it mocks", () => {
    expect(() => parseDesignDoc("x", "nope")).toThrow(/frontmatter/);
  });
});
