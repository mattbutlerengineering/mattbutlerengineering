// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installStaleChunkReload, RELOAD_GUARD_KEY } from "./reload-on-stale-chunk.js";

function preloadError(): Event {
  return new Event("vite:preloadError", { cancelable: true });
}

describe("index.html entry reload (#15321)", () => {
  it("shares the reload guard key, so the two handlers cannot loop", () => {
    const html = readFileSync(join(import.meta.dirname, "../../index.html"), "utf-8");

    expect(html).toContain(`"${RELOAD_GUARD_KEY}"`);
  });
});

describe("installStaleChunkReload", () => {
  let reload: () => void;
  let now: number;
  let storage: Storage;
  let dispose: () => void;

  beforeEach(() => {
    reload = vi.fn<() => void>();
    now = 1_000_000;
    storage = window.sessionStorage;
    storage.clear();
    dispose = installStaleChunkReload({ target: window, storage, reload, now: () => now });
  });

  afterEach(() => {
    dispose();
    // Restored here, not at the end of the one test that fakes the clock: a failing
    // assertion there would otherwise leave it faked for the next file in a shared worker.
    vi.useRealTimers();
  });

  it("reloads once when a chunk fails to load and cancels the error", () => {
    const event = preloadError();
    window.dispatchEvent(event);

    expect(reload).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it("does not reload again inside the guard window, so a genuinely broken deploy cannot loop", () => {
    window.dispatchEvent(preloadError());
    now += 5_000;
    // The reloaded page installs its own handler.
    dispose();
    dispose = installStaleChunkReload({ target: window, storage, reload, now: () => now });
    const second = preloadError();
    window.dispatchEvent(second);

    expect(reload).toHaveBeenCalledTimes(1);
    expect(second.defaultPrevented).toBe(false);
  });

  it("holds back the page's other failures while its reload is on the way (#15439)", () => {
    // Vite reports a stale route's stylesheet and its script one after the other.
    window.dispatchEvent(preloadError());
    now += 1_000;
    const script = preloadError();
    window.dispatchEvent(script);

    expect(reload).toHaveBeenCalledTimes(1);
    expect(script.defaultPrevented).toBe(true);
  });

  it("reloads again once the guard window has passed", () => {
    window.dispatchEvent(preloadError());
    now += 60_000;
    window.dispatchEvent(preloadError());

    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("leaves the error alone when sessionStorage is unavailable, since a reload could loop", () => {
    dispose();
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    } as unknown as Storage;
    dispose = installStaleChunkReload({ target: window, storage: broken, reload, now: () => now });

    const event = preloadError();
    window.dispatchEvent(event);

    expect(reload).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("refetches the failed chunk and preloaded assets past the HTTP cache before reloading (#11512)", async () => {
    dispose();
    const refetch = vi.fn<(url: string) => Promise<unknown>>(() => Promise.resolve());
    document.head.innerHTML = '<link rel="modulepreload" href="/hospitality/assets/dep-1.js">';
    dispose = installStaleChunkReload({
      target: window,
      storage,
      reload,
      now: () => now,
      refetch,
    });

    const event = Object.assign(preloadError(), {
      payload: new TypeError(
        "Failed to fetch dynamically imported module: https://example.test/hospitality/assets/Page-2.js"
      ),
    });
    window.dispatchEvent(event);

    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(refetch.mock.calls.map(([url]) => url)).toEqual([
      "https://example.test/hospitality/assets/Page-2.js",
      new URL("/hospitality/assets/dep-1.js", document.baseURI).href,
    ]);
    document.head.innerHTML = "";
  });

  it("still reloads when the refetch fails", async () => {
    dispose();
    document.head.innerHTML = '<link rel="stylesheet" href="/hospitality/assets/a.css">';
    dispose = installStaleChunkReload({
      target: window,
      storage,
      reload,
      now: () => now,
      refetch: () => Promise.reject(new Error("offline")),
    });

    window.dispatchEvent(preloadError());

    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    document.head.innerHTML = "";
  });

  it("reads the chunk URL out of WebKit's quoted message", async () => {
    dispose();
    const refetch = vi.fn<(url: string) => Promise<unknown>>(() => Promise.resolve());
    dispose = installStaleChunkReload({
      target: window,
      storage,
      reload,
      now: () => now,
      refetch,
    });

    window.dispatchEvent(
      Object.assign(preloadError(), {
        payload: new TypeError(
          "'text/html' is not a valid JavaScript MIME type for module script 'https://example.test/hospitality/assets/fr-CA-1.js'."
        ),
      })
    );

    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(refetch.mock.calls.map(([url]) => url)).toEqual([
      "https://example.test/hospitality/assets/fr-CA-1.js",
    ]);
  });

  it("reloads after a few seconds when a refetch stalls", async () => {
    vi.useFakeTimers();
    dispose();
    document.head.innerHTML = '<link rel="stylesheet" href="/hospitality/assets/a.css">';
    dispose = installStaleChunkReload({
      target: window,
      storage,
      reload,
      now: () => now,
      refetch: () => new Promise(() => {}),
    });

    window.dispatchEvent(preloadError());
    await vi.advanceTimersByTimeAsync(3_000);

    expect(reload).toHaveBeenCalledTimes(1);
    document.head.innerHTML = "";
  });

  it("stops listening after dispose", () => {
    dispose();
    window.dispatchEvent(preloadError());

    expect(reload).not.toHaveBeenCalled();
    expect(storage.getItem(RELOAD_GUARD_KEY)).toBeNull();
  });
});
