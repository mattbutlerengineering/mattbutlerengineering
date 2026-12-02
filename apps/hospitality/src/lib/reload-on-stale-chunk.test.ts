// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installStaleChunkReload, RELOAD_GUARD_KEY } from "./reload-on-stale-chunk.js";

function preloadError(): Event {
  return new Event("vite:preloadError", { cancelable: true });
}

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

  afterEach(() => dispose());

  it("reloads once when a chunk fails to load and cancels the error", () => {
    const event = preloadError();
    window.dispatchEvent(event);

    expect(reload).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it("does not reload again inside the guard window, so a genuinely broken deploy cannot loop", () => {
    window.dispatchEvent(preloadError());
    now += 5_000;
    const second = preloadError();
    window.dispatchEvent(second);

    expect(reload).toHaveBeenCalledTimes(1);
    expect(second.defaultPrevented).toBe(false);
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

  it("stops listening after dispose", () => {
    dispose();
    window.dispatchEvent(preloadError());

    expect(reload).not.toHaveBeenCalled();
    expect(storage.getItem(RELOAD_GUARD_KEY)).toBeNull();
  });
});
