import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { BrowserRouter, MemoryRouter, useLocation, useNavigate } from "react-router";
import type { MockInstance } from "vitest";
import { useScrollToTop } from "./use-scroll-to-top.js";

/** Renders at every location so pathname and hash changes re-run the hook. */
function Harness() {
  useScrollToTop();
  const location = useLocation();
  const navigate = useNavigate();

  return (
    <div>
      <div data-testid="here">{`${location.pathname}${location.hash}`}</div>
      <button data-testid="push" onClick={() => navigate("/metrics")}>
        push
      </button>
      <button data-testid="replace" onClick={() => navigate("/status", { replace: true })}>
        replace
      </button>
      <button data-testid="anchor" onClick={() => navigate("/acmm#maturity")}>
        anchor
      </button>
      <button data-testid="skip" onClick={() => navigate({ hash: "#main-content" })}>
        skip
      </button>
      <button data-testid="back" onClick={() => navigate(-1)}>
        back
      </button>
      <button data-testid="forward" onClick={() => navigate(1)}>
        forward
      </button>
    </div>
  );
}

function renderHarness() {
  return render(
    <MemoryRouter initialEntries={["/shipped"]}>
      <Harness />
    </MemoryRouter>
  );
}

const INSTANT_TOP = { top: 0, left: 0, behavior: "instant" } as const;

describe("useScrollToTop", () => {
  let windowScrollTo: MockInstance;
  let scrollY: number;

  beforeEach(() => {
    scrollY = 0;
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      get: () => scrollY,
    });
    windowScrollTo = vi.spyOn(window, "scrollTo").mockImplementation((options) => {
      // scrollTo's overloads collapse the options argument to `never` here.
      const target = options as { top?: number } | undefined;
      if (typeof target?.top === "number") scrollY = target.top;
      window.dispatchEvent(new Event("scroll"));
    });
  });

  afterEach(() => {
    windowScrollTo.mockRestore();
    Reflect.deleteProperty(window, "scrollY");
  });

  it("does not scroll on the initial load, so a reload can restore its own offset", () => {
    renderHarness();
    expect(windowScrollTo).not.toHaveBeenCalled();
  });

  it("jumps the window to the top on push navigation", () => {
    renderHarness();
    fireEvent.click(screen.getByTestId("push"));
    expect(windowScrollTo).toHaveBeenCalledWith(INSTANT_TOP);
  });

  it("jumps the window to the top on replace navigation", () => {
    renderHarness();
    fireEvent.click(screen.getByTestId("replace"));
    expect(windowScrollTo).toHaveBeenCalledWith(INSTANT_TOP);
  });

  it("stays an instant jump when the visitor prefers reduced motion", () => {
    // `behavior: "auto"` would follow `html { scroll-behavior: smooth }` and
    // animate even under prefers-reduced-motion. Route changes never glide.
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query: string) =>
      ({
        matches: query === "(prefers-reduced-motion: reduce)",
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList;

    try {
      renderHarness();
      fireEvent.click(screen.getByTestId("push"));
      expect(windowScrollTo).toHaveBeenCalledWith(INSTANT_TOP);
    } finally {
      window.matchMedia = original;
    }
  });

  it("restores the list offset on Back and the story offset on Forward", () => {
    renderHarness();
    scrollY = 3200;
    fireEvent.click(screen.getByTestId("push"));
    expect(windowScrollTo).toHaveBeenCalledWith(INSTANT_TOP);
    windowScrollTo.mockClear();

    // Chrome clamps history restoration against the short story document
    // before the list is mounted. That scroll must not replace the offset
    // Back has to reapply.
    window.dispatchEvent(new PopStateEvent("popstate"));
    scrollY = 1599;
    window.dispatchEvent(new Event("scroll"));

    fireEvent.click(screen.getByTestId("back"));
    expect(screen.getByTestId("here")).toHaveTextContent("/shipped");
    expect(windowScrollTo).toHaveBeenCalledWith({ top: 3200, left: 0, behavior: "instant" });
    windowScrollTo.mockClear();

    fireEvent.click(screen.getByTestId("forward"));
    expect(screen.getByTestId("here")).toHaveTextContent("/metrics");
    expect(windowScrollTo).toHaveBeenCalledWith(INSTANT_TOP);
  });

  it("saves a scroll that happens after a fragment popstate", async () => {
    // The skip link is a native fragment. Its popstate freezes saves, and the
    // layout effect can run before that listener, so the freeze used to stick.
    // A later Back then restored the offset from before the fragment.
    renderHarness();
    scrollY = 6000;
    window.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new PopStateEvent("popstate"));
    await Promise.resolve();

    scrollY = 3400;
    window.dispatchEvent(new Event("scroll"));
    fireEvent.click(screen.getByTestId("push"));
    windowScrollTo.mockClear();

    fireEvent.click(screen.getByTestId("back"));
    expect(screen.getByTestId("here")).toHaveTextContent("/shipped");
    expect(windowScrollTo).toHaveBeenCalledWith({ top: 3400, left: 0, behavior: "instant" });
  });

  it("keeps a native fragment entry's offset apart from the first entry's", async () => {
    // Needs the real history: MemoryRouter never writes it. A native fragment
    // entry has no router key, so React Router calls it "default", the same
    // key as the first entry.
    const originalUrl = window.location.href;
    const originalState: unknown = window.history.state;
    window.history.replaceState(null, "", "/shipped");

    try {
      render(
        <BrowserRouter>
          <Harness />
        </BrowserRouter>
      );
      scrollY = 6000;
      window.dispatchEvent(new Event("scroll"));

      // What the browser does for the skip link: a stateless entry, then popstate.
      await act(async () => {
        window.history.pushState(null, "", "/shipped#main-content");
        window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
      });
      expect(screen.getByTestId("here")).toHaveTextContent("/shipped#main-content");

      scrollY = 100;
      window.dispatchEvent(new Event("scroll"));
      windowScrollTo.mockClear();

      act(() => window.history.back());
      await waitFor(() => expect(screen.getByTestId("here").textContent).toBe("/shipped"));
      expect(windowScrollTo).toHaveBeenCalledWith({ top: 6000, left: 0, behavior: "instant" });
    } finally {
      window.history.replaceState(originalState, "", originalUrl);
    }
  });

  it("skips a navigation that targets an in-page anchor", () => {
    renderHarness();
    fireEvent.click(screen.getByTestId("anchor"));
    expect(windowScrollTo).not.toHaveBeenCalled();
  });

  it("skips a same-page hash change such as the skip link", () => {
    renderHarness();
    fireEvent.click(screen.getByTestId("skip"));
    expect(screen.getByTestId("here")).toHaveTextContent("/shipped#main-content");
    expect(windowScrollTo).not.toHaveBeenCalled();
  });
});
