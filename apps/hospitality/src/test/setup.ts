/// <reference types="@testing-library/jest-dom/vitest" />
import { afterEach, expect, vi } from "vitest";
import * as jestDomMatchers from "@testing-library/jest-dom/matchers";

expect.extend(jestDomMatchers);

// Default matchMedia for jsdom: `prefers-reduced-motion: reduce` matches, matching
// packages/rialto/src/test/setup.ts, so Rialto's `useMotionPreset().reduced` collapses
// Framer Motion Dialog/Drawer/Sheet springs to a single frame instead of running ~500-750ms
// exit animations on every close. It replaces jsdom's own matchMedia (added in 31.1.0),
// which matches against a fixed 1024px screen with motion not reduced.
// Configurable/writable so tests exercising normal motion or viewport queries can
// override it cleanly.
function defaultMatchMedia(query: string): MediaQueryList {
  return {
    matches: query === "(prefers-reduced-motion: reduce)",
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  };
}

function installDefaultMatchMedia(): void {
  if (typeof window === "undefined") return;
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: defaultMatchMedia,
  });
}

installDefaultMatchMedia();

// Anything persisted to localStorage (the onboarding draft, #10567) must not leak into the next test.
// Also restore default reduced-motion matchMedia if a test deleted window.matchMedia in afterEach.
afterEach(() => {
  if (typeof window !== "undefined") window.localStorage.clear();
  if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
    installDefaultMatchMedia();
  }
});

// axe's label-content-name-mismatch (WCAG 2.5.3) measures glyphs on a 2D canvas to skip
// icon-font ligatures. jsdom has no canvas: the rule throws, lands in `incomplete`, and
// every `violations` assertion for it passes vacuously. This stub reports ordinary text
// (width grows with length, uniform ink), so the rule evaluates names the way it does in
// a browser for text fonts. Pinned by src/test/axe-label-in-name.test.tsx.
// Node-environment test files (no DOM) have no HTMLCanvasElement to stub.
const LIGATURE_FREE_CONTEXT_KEY = Symbol("ligature-free-2d-context");
type CanvasWithStub = HTMLCanvasElement & { [LIGATURE_FREE_CONTEXT_KEY]?: object };
if (typeof HTMLCanvasElement !== "undefined") {
  HTMLCanvasElement.prototype.getContext =
    ligatureFreeGetContext as unknown as typeof HTMLCanvasElement.prototype.getContext;
}
function ligatureFreeGetContext(this: CanvasWithStub) {
  this[LIGATURE_FREE_CONTEXT_KEY] ??= {
    canvas: this,
    font: "",
    textAlign: "left",
    textBaseline: "top",
    measureText: (text: string) => ({ width: 10 * text.length }),
    fillText: () => {},
    clearRect: () => {},
    getImageData: (_x: number, _y: number, width: number, height: number) => ({
      data: new Uint8ClampedArray(Math.max(1, Math.ceil(width) * Math.ceil(height)) * 4).fill(1),
    }),
  };
  return this[LIGATURE_FREE_CONTEXT_KEY];
}

// Initialise the app's i18next instance so components render en-US text in tests.
import "../i18n/runtime.js";

// Surfaces that save through the availability saver also reload after a lost race. Suites that
// stub only the save mutation render without a QueryClient, where the real hook throws; there the
// reload is a no-op. A suite that supplies a client (or mocks the hook itself) still gets its own.
vi.mock("../hooks/useRefreshAvailability.js", async (importOriginal) => {
  const actual = await importOriginal<{ useRefreshAvailability: () => () => void }>();
  return {
    useRefreshAvailability: (): (() => void) => {
      try {
        return actual.useRefreshAvailability();
      } catch {
        return () => {};
      }
    },
  };
});
