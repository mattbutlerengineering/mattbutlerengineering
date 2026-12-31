import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render } from "@testing-library/react";
import { DustMotes } from "./DustMotes";
import { moteCount } from "./dust-motes-field";
import { PREFERS_REDUCED_MOTION, setMatchingMedia, stubMatchMedia } from "../../test/match-media";

/**
 * Each test chooses its branch through the device signal `useMotionPreset()`
 * reads: reduced by default (as `src/test/setup.ts` is), full motion in the
 * "animated" block.
 */
stubMatchMedia([PREFERS_REDUCED_MOTION]);

/* ── Canvas harness ─────────────────────────────────────────── */

const CANVAS_WIDTH = 800;
const CANVAS_HEIGHT = 600;

/** Records the paint state the engine drives, so frames can be asserted on. */
function createRecordingContext() {
  const fillStyles: string[] = [];
  const alphas: number[] = [];

  const ctx = {
    // The glow assigns a gradient object; only colour strings are recorded.
    set fillStyle(value: string | object) {
      if (typeof value === "string") fillStyles.push(value);
    },
    set globalAlpha(value: number) {
      alphas.push(value);
    },
    setTransform: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    createLinearGradient: vi.fn(() => ({
      addColorStop: vi.fn() as (offset: number, color: string) => void,
    })),
  };

  return { ctx, fillStyles, alphas };
}

type IntersectionCallback = (entries: IntersectionObserverEntry[]) => void;

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  readonly observe = vi.fn();
  readonly unobserve = vi.fn();
  readonly disconnect = vi.fn();
  readonly notify: IntersectionCallback;

  constructor(callback: IntersectionCallback) {
    this.notify = (entries) => callback(entries);
    FakeIntersectionObserver.instances.push(this);
  }
}

function setIntersecting(isIntersecting: boolean) {
  for (const observer of FakeIntersectionObserver.instances) {
    observer.notify([{ isIntersecting } as IntersectionObserverEntry]);
  }
}

function stubClientSize(size: number, property: "clientWidth" | "clientHeight") {
  Object.defineProperty(HTMLCanvasElement.prototype, property, {
    configurable: true,
    get: () => size,
  });
}

let harness: ReturnType<typeof createRecordingContext>;
let frames: FrameRequestCallback[];
let cancelSpy: ReturnType<typeof vi.spyOn>;
const originalGetContext = HTMLCanvasElement.prototype.getContext;

/** Runs the next queued animation frame. */
function step() {
  const frame = frames.shift();
  frame?.(performance.now());
}

/** Installs the real generated token stylesheet so nested scopes resolve. */
function installTokenStyles(): HTMLStyleElement {
  const style = document.createElement("style");
  style.textContent = readFileSync(resolve(__dirname, "../../tokens/colors.css"), "utf8");
  document.head.appendChild(style);
  return style;
}

beforeEach(() => {
  setMatchingMedia([PREFERS_REDUCED_MOTION]);
  harness = createRecordingContext();
  frames = [];
  FakeIntersectionObserver.instances = [];

  HTMLCanvasElement.prototype.getContext = (() =>
    harness.ctx) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  stubClientSize(CANVAS_WIDTH, "clientWidth");
  stubClientSize(CANVAS_HEIGHT, "clientHeight");

  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
  vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  cancelSpy = vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  Reflect.deleteProperty(HTMLCanvasElement.prototype, "clientWidth");
  Reflect.deleteProperty(HTMLCanvasElement.prototype, "clientHeight");
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("style");
});

/** The path the engine drew over `count` frames, as a comparable value. */
function drawnPath(count: number, pointer?: { x: number; y: number }) {
  const { unmount } = render(<DustMotes />);
  if (pointer) {
    window.dispatchEvent(
      new PointerEvent("pointermove", { clientX: pointer.x, clientY: pointer.y })
    );
  }
  for (let i = 0; i < count; i++) step();
  const path = JSON.stringify(harness.ctx.arc.mock.calls);
  unmount();
  return path;
}

/* ── Decorative contract ────────────────────────────────────── */

describe("DustMotes", () => {
  it("is aria-hidden — decorative only", () => {
    const { container } = render(<DustMotes />);
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });

  it("exposes no role", () => {
    const { container } = render(<DustMotes />);
    expect(container.firstElementChild).not.toHaveAttribute("role");
  });

  it("merges a consumer className onto the root", () => {
    const { container } = render(<DustMotes className="hero-bg" />);
    expect(container.firstElementChild).toHaveClass("hero-bg");
  });

  /* ── Reduced motion ───────────────────────────────────────── */

  describe("prefers-reduced-motion", () => {
    it("renders a static poster instead of a canvas", () => {
      const { container } = render(<DustMotes />);
      expect(container.querySelector("canvas")).toBeNull();
      expect(container.querySelector("[data-dust-motes-poster]")).not.toBeNull();
    });

    it("never starts an animation frame loop", () => {
      render(<DustMotes />);
      expect(requestAnimationFrame).not.toHaveBeenCalled();
    });

    it("registers no observers", () => {
      render(<DustMotes />);
      expect(FakeIntersectionObserver.instances).toHaveLength(0);
    });
  });

  /* ── Animated path ────────────────────────────────────────── */

  describe("animated", () => {
    beforeEach(() => {
      setMatchingMedia([]);
    });

    it("mounts a canvas and starts the frame loop", () => {
      const { container } = render(<DustMotes />);
      expect(container.querySelector("canvas")).not.toBeNull();
      expect(requestAnimationFrame).toHaveBeenCalled();
    });

    it("sizes the backing store by device pixel ratio, capped at 2", () => {
      vi.stubGlobal("devicePixelRatio", 3);
      const { container } = render(<DustMotes />);
      const canvas = container.querySelector("canvas");
      expect(canvas?.width).toBe(CANVAS_WIDTH * 2);
      expect(canvas?.height).toBe(CANVAS_HEIGHT * 2);
    });

    it("repaints an opaque surface every frame — crisp motes, no trails", () => {
      render(<DustMotes />);
      step();
      step();
      expect(harness.alphas[0]).toBe(1);
      // Per frame: the opaque surface, then the shaft glow.
      expect(harness.ctx.fillRect).toHaveBeenCalledTimes(4);
    });

    it("fills one batched path per tier — at most four, not one per mote", () => {
      render(<DustMotes />);
      step();
      expect(harness.ctx.fill.mock.calls.length).toBeGreaterThan(0);
      expect(harness.ctx.fill.mock.calls.length).toBeLessThanOrEqual(4);
      expect(harness.ctx.arc).toHaveBeenCalledTimes(moteCount(CANVAS_WIDTH, CANVAS_HEIGHT));
    });

    // A theme that leaves the tokens empty: addColorStop throws on "" (MATTBUTLERENGINEERING-N).
    it("draws frames without throwing when the colour tokens are empty", () => {
      harness.ctx.createLinearGradient.mockReturnValue({
        addColorStop: vi.fn((_offset: number, color: string) => {
          if (!color) throw new SyntaxError("The value provided could not be parsed as a color.");
        }),
      });
      render(<DustMotes />);
      expect(step).not.toThrow();
      expect(harness.ctx.arc).toHaveBeenCalled();
    });

    it("paints the shaft glow with a gradient built once, not every frame", () => {
      render(<DustMotes />);
      step();
      step();
      step();
      expect(harness.ctx.createLinearGradient).toHaveBeenCalledTimes(1);
    });

    it("fills ink motes, and gold only where the light catches them", () => {
      document.documentElement.style.setProperty("--rialto-surface", "#101010");
      document.documentElement.style.setProperty("--rialto-accent", "#c8a04a");
      document.documentElement.style.setProperty("--rialto-text-primary", "#e8e6e1");
      render(<DustMotes />);
      step();
      expect(harness.fillStyles).toContain("#101010");
      expect(harness.fillStyles).toContain("#e8e6e1");
      // The glow stop uses the accent too, so gold motes only add to it.
      expect(harness.fillStyles.filter((color) => color === "#c8a04a").length).toBeLessThanOrEqual(
        1
      );
    });

    it("keeps evolving — the motes are drawn differently a frame later", () => {
      render(<DustMotes />);
      step();
      const firstFrame = JSON.stringify(harness.ctx.arc.mock.calls);
      harness.ctx.arc.mockClear();
      step();
      expect(JSON.stringify(harness.ctx.arc.mock.calls)).not.toEqual(firstFrame);
    });

    it("releases every frame, listener and observer on unmount", () => {
      const removeWindowListener = vi.spyOn(window, "removeEventListener");
      const removeDocumentListener = vi.spyOn(document, "removeEventListener");
      const { unmount } = render(<DustMotes />);
      const observer = FakeIntersectionObserver.instances[0];

      unmount();

      expect(cancelSpy).toHaveBeenCalled();
      expect(observer?.disconnect).toHaveBeenCalled();
      expect(removeWindowListener).toHaveBeenCalledWith("pointermove", expect.any(Function));
      expect(removeWindowListener).toHaveBeenCalledWith("resize", expect.any(Function));
      expect(removeDocumentListener).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
    });

    it("observes the canvas for viewport intersection", () => {
      const { container } = render(<DustMotes />);
      const observer = FakeIntersectionObserver.instances[0];
      expect(observer?.observe).toHaveBeenCalledWith(container.querySelector("canvas"));
    });

    /* ── Playback gating ──────────────────────────────────── */

    it("pauses the loop while the canvas is off viewport, and resumes on return", () => {
      render(<DustMotes />);
      setIntersecting(false);
      expect(cancelSpy).toHaveBeenCalled();

      const queuedBefore = frames.length;
      setIntersecting(true);
      expect(frames.length).toBeGreaterThan(queuedBefore);
    });

    it("pauses the loop while the tab is hidden", () => {
      render(<DustMotes />);
      vi.spyOn(document, "hidden", "get").mockReturnValue(true);
      document.dispatchEvent(new Event("visibilitychange"));
      expect(cancelSpy).toHaveBeenCalled();
    });

    /* ── Pointer ──────────────────────────────────────────── */

    it("pushes motes aside near the pointer — the motes differ from an untouched run", () => {
      const resting = drawnPath(31);
      harness.ctx.arc.mockClear();
      frames.length = 0;
      const touched = drawnPath(31, { x: CANVAS_WIDTH / 2, y: CANVAS_HEIGHT / 2 });
      expect(touched).not.toEqual(resting);
    });

    /* ── Theme reactivity ─────────────────────────────────── */

    it("re-reads the surface token when data-theme changes", async () => {
      document.documentElement.style.setProperty("--rialto-surface", "#f6f4f0");
      render(<DustMotes />);
      step();
      expect(harness.fillStyles).toContain("#f6f4f0");

      document.documentElement.style.setProperty("--rialto-surface", "#161514");
      document.documentElement.setAttribute("data-theme", "dark");
      await vi.waitFor(() => {
        harness.fillStyles.length = 0;
        step();
        expect(harness.fillStyles).toContain("#161514");
      });
    });

    it("reads tokens from the nearest theme scope, not the document root", () => {
      document.documentElement.setAttribute("data-theme", "dark");
      document.documentElement.style.setProperty("--rialto-surface", "#161514");
      document.documentElement.style.setProperty("--rialto-accent", "#d4a23a");
      document.documentElement.style.setProperty("--rialto-text-primary", "#fdfcfa");

      const island = document.createElement("div");
      island.setAttribute("data-theme", "light");
      island.style.setProperty("--rialto-surface", "#f8f6f3");
      island.style.setProperty("--rialto-accent", "#b0841e");
      island.style.setProperty("--rialto-text-primary", "#1a1918");
      document.body.appendChild(island);

      try {
        render(<DustMotes />, { container: island });
        step();
        expect(harness.fillStyles).toContain("#f8f6f3");
        expect(harness.fillStyles).toContain("#1a1918");
        expect(harness.fillStyles).not.toContain("#161514");
      } finally {
        island.remove();
      }
    });

    it("paints a light island with the light surface while the document is dark", () => {
      const style = installTokenStyles();
      try {
        document.documentElement.setAttribute("data-theme", "dark");
        render(
          <div data-theme="dark">
            <div data-theme="light">
              <DustMotes />
            </div>
          </div>
        );
        step();
        expect(harness.fillStyles[0]).toBe("#f8f6f3");
        expect(harness.fillStyles).not.toContain("#d4a23a");
      } finally {
        style.remove();
      }
    });

    it("deepens mote opacity in the dark theme", () => {
      /** Peak mote alpha of one frame, ignoring the leading surface fill. */
      function peakAlpha(theme: string | null) {
        if (theme) document.documentElement.setAttribute("data-theme", theme);
        else document.documentElement.removeAttribute("data-theme");
        harness.alphas.length = 0;
        frames.length = 0;
        const { unmount } = render(<DustMotes />);
        step();
        unmount();
        return Math.max(...harness.alphas.slice(1));
      }

      expect(peakAlpha("dark")).toBeGreaterThan(peakAlpha(null));
    });
  });
});
