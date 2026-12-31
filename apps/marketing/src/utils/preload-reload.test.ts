import { describe, it, expect, vi, beforeEach } from "vitest";
import { installPreloadErrorReload } from "./preload-reload";

describe("installPreloadErrorReload", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it("reloads once on vite:preloadError and prevents the default throw", () => {
    const reload = vi.fn();
    const target = new EventTarget();
    installPreloadErrorReload(target, reload);
    const ev = new Event("vite:preloadError", { cancelable: true });
    target.dispatchEvent(ev);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(ev.defaultPrevented).toBe(true);
  });

  it("holds back the page's other failures while its reload is on the way (#15439)", () => {
    const reload = vi.fn();
    const target = new EventTarget();
    installPreloadErrorReload(target, reload);
    // Vite reports a stale route's stylesheet and its script one after the other.
    target.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    const script = new Event("vite:preloadError", { cancelable: true });
    target.dispatchEvent(script);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(script.defaultPrevented).toBe(true);
  });

  it("reloads again for a later deploy once the loop window has passed (#9868)", () => {
    const reload = vi.fn();
    const target = new EventTarget();
    let now = 1_000_000;
    installPreloadErrorReload(target, reload, () => now);
    target.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    now += 5 * 60_000;
    const later = new Event("vite:preloadError", { cancelable: true });
    target.dispatchEvent(later);
    expect(reload).toHaveBeenCalledTimes(2);
    expect(later.defaultPrevented).toBe(true);
  });

  it("still stops a loop: an error on the reloaded page inside the window throws", () => {
    const reload = vi.fn();
    let now = 1_000_000;
    const before = new EventTarget();
    installPreloadErrorReload(before, reload, () => now);
    before.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    now += 5_000;
    const reloaded = new EventTarget();
    installPreloadErrorReload(reloaded, reload, () => now);
    const again = new Event("vite:preloadError", { cancelable: true });
    reloaded.dispatchEvent(again);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(again.defaultPrevented).toBe(false);
  });
});
