import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { forwardRef, type ComponentProps, type ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { NotFoundPage } from "./NotFoundPage.js";

vi.mock("@mattbutlerengineering/rialto", () => ({
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  Heading: ({ children, level = 2, ...props }: ComponentProps<"h1"> & { level?: number }) => {
    const Tag = `h${level}` as "h1";
    return <Tag {...props}>{children}</Tag>;
  },
  Stack: ({ children, lang }: { children?: ReactNode; lang?: string }) => (
    <div lang={lang}>{children}</div>
  ),
  Button: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  EmptyState: forwardRef<
    HTMLDivElement,
    {
      heading?: string;
      headingLevel?: number;
      description?: string;
      action?: ReactNode;
      lang?: string;
    }
  >(function EmptyState({ heading, headingLevel = 2, description, action, lang }, ref) {
    const Tag = `h${headingLevel}` as "h1";
    return (
      <div ref={ref} lang={lang}>
        {heading ? <Tag tabIndex={-1}>{heading}</Tag> : null}
        {description ? <p>{description}</p> : null}
        {action}
      </div>
    );
  }),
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

  it.each([
    ["en-GB", "Page not found", "Back to Gen"],
    ["es-MX", "Página no encontrada", "Volver a Gen"],
    ["fr-CA", "Page introuvable", "Retour à Gen"],
  ])("speaks %s and focuses the heading", (language, title, home) => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue([language]);
    render(
      <MemoryRouter>
        <NotFoundPage />
      </MemoryRouter>
    );
    const heading = screen.getByRole("heading", { level: 1, name: title });
    expect(document.activeElement).toBe(heading);
    expect(heading.closest("[lang]")?.getAttribute("lang")).toBe(language);
    expect(screen.getByRole("link", { name: home }).getAttribute("href")).toBe("/");
    expect(document.title).toBe(`${title} | Gen`);
    vi.restoreAllMocks();
  });
});
