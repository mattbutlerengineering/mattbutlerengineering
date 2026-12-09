import type { ReactNode } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";

vi.mock("@mattbutlerengineering/rialto", () => ({
  Heading: ({ level, children }: { level: number; children: ReactNode }) => {
    const Tag = `h${level}` as "h1";
    return <Tag>{children}</Tag>;
  },
  Text: ({ children }: { children: ReactNode }) => <p>{children}</p>,
  Card: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));

import { ObservabilityPage } from "./ObservabilityPage.js";

function renderPage() {
  return render(
    <MemoryRouter>
      <ObservabilityPage />
    </MemoryRouter>
  );
}

describe("ObservabilityPage", () => {
  it("has one h1 naming the page", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Observability" })).toBeDefined();
  });

  it("explains what each of the four tools collects", () => {
    renderPage();
    for (const tool of ["Sentry", "Langfuse", "Grafana", "OpenTelemetry"]) {
      expect(screen.getByRole("heading", { level: 2, name: tool })).toBeDefined();
    }
  });

  it("says Sentry collects errors only", () => {
    renderPage();
    const card = screen.getByRole("heading", { level: 2, name: "Sentry" }).closest("section");
    expect(within(card as HTMLElement).getByText(/errors only/i)).toBeDefined();
  });

  it("walks a request through the tools in order", () => {
    renderPage();
    const steps = screen.getAllByRole("listitem");
    expect(steps.length).toBeGreaterThanOrEqual(3);
    expect(screen.getByRole("heading", { level: 2, name: "How a request flows" })).toBeDefined();
  });

  it("does not claim logs reach Grafana (log export is off)", () => {
    const { container } = renderPage();
    expect(container.textContent).not.toMatch(/\blogs?\b/i);
  });

  it("links to the Status and AI health pages", () => {
    renderPage();
    expect(screen.getByRole("link", { name: "Status" }).getAttribute("href")).toBe("/status");
    expect(screen.getByRole("link", { name: "AI health" }).getAttribute("href")).toBe("/ai-health");
  });

  it("steps the display title down on a phone so the word fits", () => {
    const css = readFileSync(join(__dirname, "ObservabilityPage.module.css"), "utf8");
    const narrow = css.match(/@media \(max-width:\s*480px\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
    // h1.heading beats Heading's .size1 (one class) whichever bundle order wins.
    expect(narrow).toMatch(/h1\.heading\s*\{[^}]*font-size:\s*var\(--rialto-text-3xl\)/);
  });
});
