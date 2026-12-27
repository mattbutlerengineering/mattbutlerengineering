import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { lazy, type ReactNode } from "react";
import { App } from "./App.js";

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  RialtoProvider: ({ children }: { children?: ReactNode }) => (
    <div data-testid="rialto-provider">{children}</div>
  ),
  GlobalNav: ({
    menu,
    currentPath,
  }: {
    menu?: { label: string; items: { label: string; href: string; current?: boolean }[] };
    currentPath?: string;
  }) => (
    <nav data-testid="global-nav" data-current-path={currentPath}>
      {menu && (
        <ul data-testid="nav-menu" data-label={menu.label}>
          {menu.items.map((i) => (
            <li key={i.href} data-current={i.current ? "true" : "false"}>
              {i.href}
            </li>
          ))}
        </ul>
      )}
    </nav>
  ),
  Footer: ({
    columns,
  }: {
    columns?: { title: string; links: { label: string; href: string }[] }[];
  }) => (
    <footer data-testid="footer">
      {columns?.map((col) => (
        <ul key={col.title} data-testid="footer-column" data-title={col.title}>
          {col.links.map((link) => (
            <li key={link.href}>{link.href}</li>
          ))}
        </ul>
      ))}
    </footer>
  ),
  Text: ({ children }: { children?: ReactNode }) => <span data-testid="text">{children}</span>,
  Skeleton: ({ variant, height }: { variant?: string; height?: string }) => (
    <div data-testid="home-fallback" data-variant={variant} data-height={height} />
  ),
}));

// These tests read the shell before any page arrives. A real chunk that resolves
// after a synchronous test has moved on warns "A suspended resource finished
// loading inside a test" and fails it under load (#14058).
vi.mock("./utils/lazy-page", () => ({
  lazyPage: () => lazy(() => new Promise<never>(() => undefined)),
}));

describe("App", () => {
  it("does not focus main on the initial load, so the first Tab can reach the skip link", () => {
    // The mount effect used to call main.focus() while the lazy route was still
    // a non-tabbable skeleton. Chrome then continues Tab from after <main>,
    // so the first stops are the footer links.
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App theme="light" onThemeToggle={vi.fn()} />
      </MemoryRouter>
    );
    expect(document.getElementById("main-content")).not.toHaveFocus();
  });

  it("renders the root app with routing", () => {
    render(
      <MemoryRouter>
        <App theme="light" onThemeToggle={vi.fn()} />
      </MemoryRouter>
    );
    expect(screen.getByTestId("global-nav")).toBeInTheDocument();
    expect(screen.getByTestId("footer")).toBeInTheDocument();
  });

  it("reserves the home route's content height before HomePage lazy-loads, so the footer never paints above it", () => {
    // Regression test for #4835: the footer used to render directly under
    // GlobalNav (in-viewport) while HomePage's lazy chunk was still loading,
    // then got shoved off-screen once real content mounted (CLS 0.28+).
    // The Suspense fallback for "/" must reserve the same height Hero
    // commits to (minHeight="90vh"), so nothing shifts once it resolves.
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App theme="light" onThemeToggle={vi.fn()} />
      </MemoryRouter>
    );
    const fallback = screen.getByTestId("home-fallback");
    expect(fallback).toHaveAttribute("data-variant", "rect");
    expect(fallback).toHaveAttribute("data-height", "90vh");
    expect(fallback.parentElement).toHaveAttribute("data-route-fallback", "");
  });

  it.each(["/acmm", "/metrics", "/ai-health"])(
    "shows a loading state in the main area while %s lazy-loads, never a blank area (#8640)",
    (path) => {
      render(
        <MemoryRouter initialEntries={[path]}>
          <App theme="light" onThemeToggle={vi.fn()} />
        </MemoryRouter>
      );
      const status = screen.getByRole("status", { name: "Loading page" });
      expect(status).toHaveAttribute("aria-busy", "true");
      expect(status).toHaveAttribute("data-route-fallback", "");
      expect(status.closest("main")).not.toBeNull();
    }
  );

  it("gives the nav an Engineering menu and marks the current page", () => {
    render(
      <MemoryRouter initialEntries={["/shipped/some-story"]}>
        <App theme="light" onThemeToggle={vi.fn()} />
      </MemoryRouter>
    );
    const menu = screen.getByTestId("nav-menu");
    expect(menu.getAttribute("data-label")).toBe("Engineering");
    expect(Array.from(menu.children).map((li) => li.textContent)).toEqual([
      "/metrics",
      "/shipped",
      "/status",
      "/ai-health",
      "/acmm",
      "/observability",
    ]);
    const current = Array.from(menu.children).filter(
      (li) => li.getAttribute("data-current") === "true"
    );
    expect(current.map((li) => li.textContent)).toEqual(["/shipped"]);
  });

  it("lists /gen and the dashboard pages in the footer Projects column, alongside Rialto and Hospitality (#9007)", () => {
    render(
      <MemoryRouter>
        <App theme="light" onThemeToggle={vi.fn()} />
      </MemoryRouter>
    );
    const projectsColumn = screen
      .getAllByTestId("footer-column")
      .find((col) => col.getAttribute("data-title") === "Projects");
    expect(projectsColumn).toBeDefined();
    expect(Array.from(projectsColumn!.children).map((li) => li.textContent)).toEqual([
      "/rialto/",
      "/hospitality/",
      "/gen/",
      "/metrics",
      "/shipped",
      "/status",
      "/ai-health",
      "/acmm",
      "/observability",
      "/designs",
    ]);
  });

  it("redirects the retired /weekly page to the homepage", () => {
    render(
      <MemoryRouter initialEntries={["/weekly"]}>
        <App theme="light" onThemeToggle={vi.fn()} />
      </MemoryRouter>
    );
    expect(screen.getByTestId("global-nav").getAttribute("data-current-path")).toBe("/");
  });

  it("does not focus main when a load-time redirect settles, before any click", () => {
    render(
      <MemoryRouter initialEntries={["/weekly"]}>
        <App theme="light" onThemeToggle={vi.fn()} />
      </MemoryRouter>
    );
    expect(document.getElementById("main-content")).not.toHaveFocus();
  });

  it.each(["/", "/metrics", "/shipped", "/not-a-page"])(
    "tells the nav the current path (%s) so Home is current only on the index",
    (path) => {
      render(
        <MemoryRouter initialEntries={[path]}>
          <App theme="light" onThemeToggle={vi.fn()} />
        </MemoryRouter>
      );
      expect(screen.getByTestId("global-nav").getAttribute("data-current-path")).toBe(path);
    }
  );
});
