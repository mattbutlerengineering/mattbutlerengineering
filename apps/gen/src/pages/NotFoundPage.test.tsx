import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { NotFoundPage } from "./NotFoundPage.js";

vi.mock("@mattbutlerengineering/rialto", () => ({
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  Heading: ({ children, level = 2 }: { children?: ReactNode; level?: number }) => {
    const Tag = `h${level}` as "h1";
    return <Tag>{children}</Tag>;
  },
  Stack: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  useTheme: () => ({ theme: "dark", toggleTheme: vi.fn() }),
  GlobalNav: () => (
    <nav aria-label="Global">
      <a href="/">MBE</a>
    </nav>
  ),
  Footer: ({ copyright }: { copyright?: string }) => <footer>{copyright}</footer>,
}));

describe("NotFoundPage", () => {
  it("names the missing page and links back to Gen", () => {
    render(
      <MemoryRouter>
        <NotFoundPage />
      </MemoryRouter>
    );
    expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeDefined();
    expect(screen.getByText("That address isn't a Gen page.")).toBeDefined();
    expect(screen.getByRole("link", { name: "Back to Gen" }).getAttribute("href")).toBe("/");
    const main = screen.getByRole("main");
    expect(main.id).toBe("main-content");
    expect(main.tabIndex).toBe(-1);
    expect(screen.getByRole("link", { name: "Skip to main content" })).toBeDefined();
  });

  it("sets a not-found document title and restores the previous one", () => {
    document.title = "Gen | Matt Butler Engineering";
    const { unmount } = render(
      <MemoryRouter>
        <NotFoundPage />
      </MemoryRouter>
    );
    expect(document.title).toBe("Page not found | Gen");
    unmount();
    expect(document.title).toBe("Gen | Matt Butler Engineering");
  });
});
