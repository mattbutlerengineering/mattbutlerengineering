/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { NotFoundPage } from "./NotFoundPage.js";
import { notFoundCopy } from "./not-found-copy.js";
import { useRouteMeta } from "../utils/route-meta.js";

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Heading: ({ children, level, ...props }: any) => {
    const Tag = `h${level}` as any;
    return <Tag {...props}>{children}</Tag>;
  },
  Text: ({ children }: any) => <p>{children}</p>,
  Stack: ({ children }: any) => <div>{children}</div>,
}));

function renderNotFoundPage() {
  return render(
    <MemoryRouter>
      <NotFoundPage />
    </MemoryRouter>
  );
}

describe("NotFoundPage", () => {
  const originalTitle = document.title;

  beforeEach(() => {
    document.title = originalTitle;
  });

  afterEach(() => {
    document.title = originalTitle;
  });

  it("renders the 404 heading", () => {
    renderNotFoundPage();
    expect(screen.getByRole("heading", { name: "404" })).toBeInTheDocument();
  });

  it("renders the explanatory message", () => {
    renderNotFoundPage();
    expect(screen.getByText(/Wrong door\. That page never made the list\./i)).toBeInTheDocument();
  });

  it("renders Back to home as a single link to /, with no nested button", () => {
    renderNotFoundPage();
    const homeLinks = screen.getAllByRole("link", { name: "Back to home" });
    expect(homeLinks).toHaveLength(1);
    expect(homeLinks[0]).toHaveAttribute("href", "/");
    expect(homeLinks[0]?.querySelector("button")).toBeNull();
    expect(screen.queryByRole("button", { name: "Back to home" })).not.toBeInTheDocument();
  });

  it("renders suggested links for Design System and Hospitality", () => {
    renderNotFoundPage();
    expect(screen.getByText("Design System")).toBeInTheDocument();
    expect(screen.getByText("Hospitality")).toBeInTheDocument();
  });

  it("does NOT render the Home link in the suggested links (it is filtered out)", () => {
    renderNotFoundPage();
    // "Back to home" button covers the home shortcut; the suggested link row excludes "/"
    const links = screen.queryAllByRole("link");
    const suggestedHomeLinks = links.filter(
      (el) => el.textContent === "Home" && el.getAttribute("href") === "/"
    );
    expect(suggestedHomeLinks).toHaveLength(0);
  });

  it("sets document title on mount", () => {
    renderNotFoundPage();
    expect(document.title).toBe("Page not found — Matt Butler Engineering");
  });

  it("restores document title on unmount", () => {
    document.title = "Other Page";
    const { unmount } = renderNotFoundPage();
    expect(document.title).toBe("Page not found — Matt Butler Engineering");
    unmount();
    expect(document.title).toBe("Matt Butler Engineering");
  });

  it("renders the Design System suggested link with correct href", () => {
    renderNotFoundPage();
    const dsLink = screen.getByText("Design System").closest("a");
    expect(dsLink).toHaveAttribute("href", "/rialto/");
  });

  it("renders the Hospitality suggested link with correct href", () => {
    renderNotFoundPage();
    const hospLink = screen.getByText("Hospitality").closest("a");
    expect(hospLink).toHaveAttribute("href", "/hospitality/");
  });
});

describe("NotFoundPage language and focus", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["en-GB", "Back to home"],
    ["es-MX", "Volver al inicio"],
    ["fr-CA", "Retour à l'accueil"],
  ])("speaks %s and focuses the heading", (language, home) => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue([language]);
    renderNotFoundPage();
    const heading = screen.getByRole("heading", { level: 1 });
    expect(document.activeElement).toBe(heading);
    expect(heading.closest("[lang]")?.getAttribute("lang")).toBe(language);
    expect(screen.getByRole("link", { name: home }).getAttribute("href")).toBe("/");
  });
});

// An already-loaded (cached) 404 chunk mounts in the same commit as the app shell, so the parent's
// route-meta effect runs after the page's and must not put the English shell title back.
describe("NotFoundPage under useRouteMeta", () => {
  function Shell() {
    useRouteMeta();
    return <NotFoundPage />;
  }

  it("keeps the visitor's localized title", () => {
    vi.spyOn(window.navigator, "languages", "get").mockReturnValue(["es-MX"]);
    document.title = "Matt Butler Engineering";
    render(
      <MemoryRouter initialEntries={["/nope"]}>
        <Shell />
      </MemoryRouter>
    );
    expect(document.title).toBe(notFoundCopy().documentTitle);
    expect(document.title).not.toBe("Matt Butler Engineering");
    vi.restoreAllMocks();
  });
});
