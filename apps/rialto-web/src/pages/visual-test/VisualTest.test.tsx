import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from "vitest";
import { render, screen } from "@testing-library/react";
import { VisualTest } from "./VisualTest";

describe("VisualTest", () => {
  let warnSpy: MockInstance<typeof console.warn>;

  // The harness mounts several Banner variants side by side on purpose.
  beforeEach(() => {
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    for (const [message] of warnSpy.mock.calls) {
      expect(message).toContain("Banner is meant to be one-per-page");
    }
    warnSpy.mockRestore();
  });

  it("renders a semantic level-1 heading for the harness title", () => {
    render(
      <main>
        <VisualTest />
      </main>
    );
    expect(screen.getByRole("heading", { level: 1, name: "Visual Test Harness" })).toBeVisible();
  });

  it("maintains sequential heading levels without skipping", () => {
    const { container } = render(
      <main>
        <VisualTest />
      </main>
    );
    const headings = Array.from(container.querySelectorAll("h1, h2, h3, h4, h5, h6"));
    expect(headings.length).toBeGreaterThan(0);
    expect(headings[0]!.tagName).toBe("H1");

    let prevLevel = 1;
    for (const heading of headings.slice(1)) {
      const level = Number(heading.tagName.slice(1));
      expect(
        level,
        `heading "${heading.textContent}" jumped from h${prevLevel} to h${level}`
      ).toBeLessThanOrEqual(prevLevel + 1);
      prevLevel = level;
    }
  });
});
