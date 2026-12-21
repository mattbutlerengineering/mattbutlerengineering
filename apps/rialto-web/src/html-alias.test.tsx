import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { RialtoProvider, ToastProvider } from "@mattbutlerengineering/rialto";
import { routeTree } from "./routes";

const ORIGIN = "https://mattbutlerengineering.com";

/** The head tags a prerendered shell ships with. */
function installShell(robots: string): void {
  document.head.innerHTML = [
    `<meta name="robots" content="${robots}" />`,
    `<link rel="canonical" href="${ORIGIN}/rialto/" />`,
  ].join("");
}

function robots(): string | null {
  return document.head.querySelector('meta[name="robots"]')?.getAttribute("content") ?? null;
}

function canonical(): string | null {
  return document.head.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? null;
}

function renderAt(url: string) {
  const router = createMemoryRouter(routeTree, {
    basename: "/rialto",
    initialEntries: [url],
  });
  render(
    <RialtoProvider>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </RialtoProvider>
  );
  return router;
}

describe("prerendered files audited by name (#11642)", () => {
  // jsdom has no Element.scrollTo; the showcase shell calls it on mount.
  beforeAll(() => {
    Element.prototype.scrollTo = vi.fn();
  });

  afterEach(() => {
    cleanup();
    document.head.innerHTML = "";
  });

  it.each([
    ["/rialto/index.html", "/rialto", `${ORIGIN}/rialto/`],
    ["/rialto/privacy.html", "/rialto/privacy", `${ORIGIN}/rialto/privacy`],
    ["/rialto//privacy.html", "/rialto/privacy", `${ORIGIN}/rialto/privacy`],
    [
      "/rialto/components/accordion.html",
      "/rialto/components/accordion",
      `${ORIGIN}/rialto/components/accordion`,
    ],
    [
      "/rialto/components/alert.html",
      "/rialto/components/alert",
      `${ORIGIN}/rialto/components/alert`,
    ],
    ["/rialto/demos/index.html", "/rialto/demos", `${ORIGIN}/rialto/demos/`],
    ["/rialto/demos/login.html", "/rialto/demos/login", `${ORIGIN}/rialto/demos/login`],
  ])("serves %s as the clean route, not the noindex 404", async (url, pathname, href) => {
    installShell("index, follow");
    const router = renderAt(url);

    const LAZY_ROUTE_WAIT = { timeout: 10_000 };

    await waitFor(() => expect(router.state.location.pathname).toBe(pathname), LAZY_ROUTE_WAIT);
    expect(
      (await screen.findAllByRole("heading", { level: 1 }, LAZY_ROUTE_WAIT)).length
    ).toBeGreaterThan(0);
    expect(screen.queryByText("Page not found")).toBeNull();
    expect(canonical()).toBe(href);
    expect(robots()).toBe("index, follow");
  });

  it("keeps visual-test.html noindex", async () => {
    installShell("noindex");
    const router = renderAt("/rialto/visual-test.html");

    await waitFor(() => expect(router.state.location.pathname).toBe("/rialto/visual-test"), {
      timeout: 10_000,
    });
    expect(robots()).toBe("noindex");
  });

  it("keeps the query string and hash", async () => {
    installShell("index, follow");
    const router = renderAt("/rialto/privacy.html?from=audit#contact");

    await waitFor(() => expect(router.state.location.pathname).toBe("/rialto/privacy"), {
      timeout: 10_000,
    });
    expect(router.state.location.search).toBe("?from=audit");
    expect(router.state.location.hash).toBe("#contact");
  });

  it("still serves the noindex 404 for a .html file that matches no route", async () => {
    installShell("index, follow");
    const router = renderAt("/rialto/no-such-page.html");

    await waitFor(() => expect(router.state.location.pathname).toBe("/rialto/no-such-page"), {
      timeout: 10_000,
    });
    await waitFor(() => expect(robots()).toBe("noindex, nofollow"), { timeout: 10_000 });
  });
});
