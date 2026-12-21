import "@testing-library/jest-dom/vitest";
import { vi } from "vitest";

// jsdom has no matchMedia; rialto's device context and framer-motion both read
// it. Match `(prefers-reduced-motion: reduce)` by default (mirroring
// packages/rialto/src/test/setup.ts) so Framer Motion transitions collapse to
// a single frame across showcase page tests while light/dark/viewport queries
// stay false.
Object.defineProperty(window, "matchMedia", {
  writable: true,
  configurable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: query === "(prefers-reduced-motion: reduce)",
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});
