import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// jsdom has no WebGL: swap the renderer for a fake so the scene's own wiring runs for real.
const renderer = vi.hoisted(() => ({ render: vi.fn() }));
vi.mock("three", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  class FakeRenderer {
    setClearColor() {}
    setPixelRatio() {}
    setSize() {}
    render = renderer.render;
    forceContextLoss() {}
    dispose() {}
  }
  return { ...actual, WebGLRenderer: FakeRenderer };
});

import { startPassageScene } from "./passage-scene";

type Listener = (event: { matches: boolean }) => void;

function fakeMedia() {
  const listeners = new Map<string, Set<Listener>>();
  const forQuery = (query: string) => {
    const set = listeners.get(query) ?? new Set<Listener>();
    listeners.set(query, set);
    return set;
  };
  const matchMedia = vi.fn((query: string) => ({
    matches: false,
    addEventListener: (_: string, fn: Listener) => forQuery(query).add(fn),
    removeEventListener: (_: string, fn: Listener) => forQuery(query).delete(fn),
  }));
  const fire = (query: string, matches: boolean) =>
    forQuery(query).forEach((fn) => fn({ matches }));
  return { matchMedia, fire, count: (query: string) => forQuery(query).size };
}

const MOTION = "(prefers-reduced-motion: reduce)";
const SCHEME = "(prefers-color-scheme: dark)";

describe("startPassageScene listeners", () => {
  const raf = vi.fn(() => 1);
  let media: ReturnType<typeof fakeMedia>;
  let canvas: HTMLCanvasElement;

  const start = (reducedMotion = false) =>
    startPassageScene(canvas, { step: { gate: 1, outcome: "booked" }, reducedMotion });

  beforeEach(() => {
    media = fakeMedia();
    vi.stubGlobal("matchMedia", media.matchMedia);
    vi.stubGlobal("requestAnimationFrame", raf);
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    canvas = document.createElement("canvas");
    canvas.getContext = (() => ({})) as unknown as typeof canvas.getContext;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("animates a step while motion is allowed, then snaps once reduced motion turns on live", () => {
    const scene = start(false);
    scene.setStep({ gate: 5, outcome: "booked" });
    expect(raf).toHaveBeenCalledTimes(1);

    raf.mockClear();
    renderer.render.mockClear();
    media.fire(MOTION, true);
    scene.setStep({ gate: 2, outcome: "booked" });
    expect(raf).not.toHaveBeenCalled();
    expect(renderer.render).toHaveBeenCalledTimes(1);
    scene.dispose();
  });

  it("repaints on a colour-scheme change and stops listening after dispose", () => {
    const scene = start();
    expect(media.count(SCHEME)).toBe(1);
    expect(media.count(MOTION)).toBe(1);

    renderer.render.mockClear();
    media.fire(SCHEME, true);
    expect(renderer.render).toHaveBeenCalledTimes(1);

    scene.dispose();
    expect(media.count(SCHEME)).toBe(0);
    expect(media.count(MOTION)).toBe(0);
    renderer.render.mockClear();
    media.fire(SCHEME, false);
    expect(renderer.render).not.toHaveBeenCalled();
  });
});
