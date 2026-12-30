import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  installHistoryScrollRestoration,
  HISTORY_SCROLL_STORAGE_KEY,
} from "./history-scroll-restoration.js";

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
    history.replaceState({ idx: 0, key: "metrics" }, "", "/metrics");
    Object.defineProperty(history, "scrollRestoration", {
      configurable: true,
      writable: true,
      value: "auto",
    });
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
    sessionStorage.setItem(HISTORY_SCROLL_STORAGE_KEY, JSON.stringify({ "0|/metrics": 700 }));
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
      "0|/metrics": 700,
    });
    setScrollHeight(5000);
    await vi.waitFor(() => {
      expect(scrollTo).toHaveBeenCalledWith({ top: 700, left: 0, behavior: "instant" });
    });
    expect(scrollY).toBe(700);
  });

  it("restores a saved offset on a client-side popstate after the document reloaded", async () => {
    setNavigationType("navigate");
    sessionStorage.setItem(HISTORY_SCROLL_STORAGE_KEY, JSON.stringify({ "0|/metrics": 700 }));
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

  /** A reload whose route fallback is still up, so the restore is pending. */
  function startPendingRestore(): () => Promise<void> {
    setNavigationType("reload");
    sessionStorage.setItem(HISTORY_SCROLL_STORAGE_KEY, JSON.stringify({ "0|/metrics": 700 }));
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
    history.pushState({ idx: 1 }, "", "/shipped");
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
    sessionStorage.setItem(HISTORY_SCROLL_STORAGE_KEY, JSON.stringify({ "0|/metrics": 700 }));
    uninstall = installHistoryScrollRestoration();
    scrollTo.mockClear();
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
