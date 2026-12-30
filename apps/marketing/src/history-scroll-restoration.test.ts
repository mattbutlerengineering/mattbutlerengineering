import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  installHistoryScrollRestoration,
  HISTORY_SCROLL_ENTRY_KEY,
  HISTORY_SCROLL_STORAGE_KEY,
} from "./history-scroll-restoration.js";

const METRICS_ENTRY = "metrics-entry";
const METRICS_SCROLL_KEY = `${METRICS_ENTRY}|/metrics`;

// `vi.restoreAllMocks()` does not undo `Object.defineProperty`, so every
// property these tests redefine is put back by hand.
const patched = [
  [window, "scrollY"],
  [window, "innerHeight"],
  [document.documentElement, "scrollHeight"],
  [performance, "getEntriesByType"],
  [history, "scrollRestoration"],
] as const;
const originals = patched.map(
  ([target, key]) => [target, key, Object.getOwnPropertyDescriptor(target, key)] as const
);

function setScrollHeight(height: number): void {
  Object.defineProperty(document.documentElement, "scrollHeight", {
    configurable: true,
    get: () => height,
  });
}

/** What App stamps on `<main>` once React has committed a route. */
function renderRoute(path: string): void {
  document.querySelector("main")?.remove();
  const main = document.createElement("main");
  main.setAttribute("data-rendered-path", path);
  document.body.append(main);
}

function setNavigationType(type: string): void {
  Object.defineProperty(performance, "getEntriesByType", {
    configurable: true,
    writable: true,
    value: () => [{ type }],
  });
}

describe("installHistoryScrollRestoration", () => {
  let scrollY: number;
  let uninstall: (() => void) | undefined;
  let scrollTo: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    sessionStorage.clear();
    scrollY = 0;
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      get: () => scrollY,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      get: () => 800,
    });
    scrollTo = vi.spyOn(window, "scrollTo").mockImplementation((options) => {
      const target = options as { top?: number } | undefined;
      if (typeof target?.top === "number") scrollY = target.top;
    });
    setScrollHeight(2400);
    history.replaceState(
      { idx: 0, key: "metrics", [HISTORY_SCROLL_ENTRY_KEY]: METRICS_ENTRY },
      "",
      "/metrics"
    );
    Object.defineProperty(history, "scrollRestoration", {
      configurable: true,
      writable: true,
      value: "auto",
    });
    renderRoute("/metrics");
  });

  afterEach(() => {
    uninstall?.();
    uninstall = undefined;
    scrollTo.mockRestore();
    vi.restoreAllMocks();
    for (const [target, key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(target, key, descriptor);
      else Reflect.deleteProperty(target, key);
    }
    document.body.replaceChildren();
  });

  it("leaves a fresh navigation at the top", () => {
    setNavigationType("navigate");
    sessionStorage.setItem(
      HISTORY_SCROLL_STORAGE_KEY,
      JSON.stringify({ [METRICS_SCROLL_KEY]: 700 })
    );
    uninstall = installHistoryScrollRestoration();
    expect(history.scrollRestoration).toBe("manual");
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("saves the offset and restores it on Back once the document is tall enough", async () => {
    setNavigationType("navigate");
    uninstall = installHistoryScrollRestoration();
    scrollY = 700;
    window.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("pagehide"));
    uninstall();

    scrollY = 0;
    scrollTo.mockClear();
    setScrollHeight(1354);
    const fallback = document.createElement("div");
    fallback.setAttribute("data-route-fallback", "");
    document.body.append(fallback);
    setNavigationType("back_forward");

    uninstall = installHistoryScrollRestoration();
    expect(scrollTo).not.toHaveBeenCalled();

    fallback.remove();
    scrollY = 0;
    window.dispatchEvent(new Event("scroll"));
    expect(JSON.parse(sessionStorage.getItem(HISTORY_SCROLL_STORAGE_KEY) ?? "{}")).toEqual({
      [METRICS_SCROLL_KEY]: 700,
    });
    setScrollHeight(5000);
    await vi.waitFor(() => {
      expect(scrollTo).toHaveBeenCalledWith({ top: 700, left: 0, behavior: "instant" });
    });
    expect(scrollY).toBe(700);
  });

  it("restores a saved offset on a client-side popstate after the document reloaded", async () => {
    setNavigationType("navigate");
    sessionStorage.setItem(
      HISTORY_SCROLL_STORAGE_KEY,
      JSON.stringify({ [METRICS_SCROLL_KEY]: 700 })
    );
    uninstall = installHistoryScrollRestoration();
    scrollTo.mockClear();
    scrollY = 0;
    setScrollHeight(5000);
    window.dispatchEvent(new PopStateEvent("popstate"));
    await vi.waitFor(() => {
      expect(scrollTo).toHaveBeenCalledWith({ top: 700, left: 0, behavior: "instant" });
    });
    expect(scrollY).toBe(700);
  });

  it("does not apply a popstate offset to the page being left, however tall it is", async () => {
    setNavigationType("navigate");
    sessionStorage.setItem(
      HISTORY_SCROLL_STORAGE_KEY,
      JSON.stringify({ [METRICS_SCROLL_KEY]: 700 })
    );
    uninstall = installHistoryScrollRestoration();
    // Back to /metrics fires popstate while the previous route is still on screen.
    renderRoute("/shipped/a-story");
    setScrollHeight(5000);
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(scrollTo).not.toHaveBeenCalled();

    renderRoute("/metrics");
    await vi.waitFor(() => {
      expect(scrollTo).toHaveBeenCalledWith({ top: 700, left: 0, behavior: "instant" });
    });
  });

  /** A reload whose route fallback is still up, so the restore is pending. */
  function startPendingRestore(): () => Promise<void> {
    setNavigationType("reload");
    sessionStorage.setItem(
      HISTORY_SCROLL_STORAGE_KEY,
      JSON.stringify({ [METRICS_SCROLL_KEY]: 700 })
    );
    setScrollHeight(1354);
    const fallback = document.createElement("div");
    fallback.setAttribute("data-route-fallback", "");
    document.body.append(fallback);
    uninstall = installHistoryScrollRestoration();
    expect(scrollTo).not.toHaveBeenCalled();

    return async () => {
      fallback.remove();
      setScrollHeight(5000);
      await new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
    };
  }

  it("still restores when the route takes longer than the timeout to render", async () => {
    vi.useFakeTimers();
    try {
      startPendingRestore();
      await vi.advanceTimersByTimeAsync(6000);
      // Clamping to the skeleton here would strand the visitor at 554.
      expect(scrollTo).not.toHaveBeenCalled();

      setScrollHeight(5000);
      document.querySelector("[data-route-fallback]")?.remove();
      await vi.advanceTimersByTimeAsync(20);
      expect(scrollY).toBe(700);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clamps once the route has rendered and stayed too short for the timeout", async () => {
    vi.useFakeTimers();
    try {
      startPendingRestore();
      await vi.advanceTimersByTimeAsync(6000);
      document.querySelector("[data-route-fallback]")?.remove();
      await vi.advanceTimersByTimeAsync(4000);
      expect(scrollTo).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1100);
      expect(scrollY).toBe(554);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["wheel", "touchstart", "keydown", "pointerdown"])(
    "does not restore after a %s while the page is still short",
    async (input) => {
      const finishLoading = startPendingRestore();
      scrollY = 120;
      window.dispatchEvent(new Event(input));
      await finishLoading();
      expect(scrollTo).not.toHaveBeenCalled();
      expect(scrollY).toBe(120);
    }
  );

  it("does not apply a pending offset to the page a client-side navigation opens", async () => {
    const finishLoading = startPendingRestore();
    history.pushState({ idx: 1, [HISTORY_SCROLL_ENTRY_KEY]: "shipped-entry" }, "", "/shipped");
    await finishLoading();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("restores the previous scrollRestoration value on uninstall", () => {
    setNavigationType("navigate");
    uninstall = installHistoryScrollRestoration();
    expect(history.scrollRestoration).toBe("manual");
    uninstall();
    uninstall = undefined;
    expect(history.scrollRestoration).toBe("auto");
  });

  it("does not restore a bfcache pageshow, which already kept the offset", () => {
    setNavigationType("back_forward");
    sessionStorage.setItem(
      HISTORY_SCROLL_STORAGE_KEY,
      JSON.stringify({ [METRICS_SCROLL_KEY]: 700 })
    );
    uninstall = installHistoryScrollRestoration();
    scrollTo.mockClear();
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("scrolls a popstate back to the top when that entry was left at 0", async () => {
    setNavigationType("navigate");
    history.replaceState({ idx: 0 }, "", "/shipped");
    uninstall = installHistoryScrollRestoration();
    const shippedState = history.state;
    scrollY = 0;
    window.dispatchEvent(new Event("pagehide"));
    history.pushState({ idx: 1, key: "story" }, "", "/shipped/story");
    scrollY = 700;
    window.dispatchEvent(new Event("scroll"));
    scrollTo.mockClear();

    history.replaceState(shippedState, "", "/shipped");
    scrollY = 700;
    renderRoute("/shipped");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await vi.waitFor(() => {
      expect(scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: "instant" });
    });
    expect(scrollY).toBe(0);
  });

  it("still installs when crypto.randomUUID is unavailable", () => {
    // randomUUID is limited to secure contexts. Plain http on a non-localhost
    // host leaves it undefined, and mountApp calls install before React renders.
    const original = crypto.randomUUID;
    Object.defineProperty(crypto, "randomUUID", {
      configurable: true,
      value: undefined,
    });
    try {
      setNavigationType("navigate");
      history.replaceState({ idx: 0 }, "", "/metrics");
      uninstall = installHistoryScrollRestoration();
      const state = history.state as { mbeScrollEntry?: unknown };
      expect(typeof state.mbeScrollEntry).toBe("string");
      expect(String(state.mbeScrollEntry).length).toBeGreaterThan(0);
    } finally {
      Object.defineProperty(crypto, "randomUUID", {
        configurable: true,
        writable: true,
        value: original,
      });
    }
  });

  it("keeps the first visit's offset when a later visit reloads the same path", async () => {
    // Full `<a href>` loads restart React Router at `{ idx: 0 }` with no key.
    // Two /shipped entries in one tab therefore share idx and path.
    setNavigationType("navigate");
    history.replaceState({ idx: 0 }, "", "/shipped");
    uninstall = installHistoryScrollRestoration();
    const firstState = history.state;
    scrollY = 700;
    window.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("pagehide"));
    uninstall();

    history.replaceState({ idx: 0 }, "", "/");
    scrollY = 0;
    uninstall = installHistoryScrollRestoration();
    window.dispatchEvent(new Event("pagehide"));
    uninstall();

    history.replaceState({ idx: 0 }, "", "/shipped");
    scrollY = 0;
    uninstall = installHistoryScrollRestoration();
    window.dispatchEvent(new Event("pagehide"));
    uninstall();

    history.replaceState(firstState, "", "/shipped");
    renderRoute("/shipped");
    scrollY = 0;
    scrollTo.mockClear();
    setScrollHeight(5000);
    setNavigationType("back_forward");
    uninstall = installHistoryScrollRestoration();
    await vi.waitFor(() => {
      expect(scrollTo).toHaveBeenCalledWith({ top: 700, left: 0, behavior: "instant" });
    });
    expect(scrollY).toBe(700);
  });
});
