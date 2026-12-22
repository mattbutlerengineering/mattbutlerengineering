import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { RialtoProvider } from "../RialtoProvider";
import { useMotionPreset, useStaticReducedMotion } from "../useMotionPreset";
import { useDeviceContext, type DeviceContext } from "../useDeviceContext";
import { boop, precision, precisionExit, spring, springGentle } from "../../tokens/motion";
import { vibes } from "../vibes";

vi.mock("../useDeviceContext", () => ({
  useDeviceContext: vi.fn(),
}));

const baseDevice: DeviceContext = {
  pointer: "fine",
  viewport: "desktop",
  reducedMotion: false,
  colorScheme: "light",
  saveData: false,
};

function setDevice(overrides: Partial<DeviceContext>): void {
  vi.mocked(useDeviceContext).mockReturnValue({ ...baseDevice, ...overrides });
}

function withProvider({ children }: { children: ReactNode }) {
  return <RialtoProvider>{children}</RialtoProvider>;
}

beforeEach(() => {
  setDevice({});
});

describe("useMotionPreset — the JS motion channel", () => {
  it("returns the static token presets under the default vibe", () => {
    const { result } = renderHook(() => useMotionPreset(), { wrapper: withProvider });
    expect(result.current.precision).toEqual(precision);
    expect(result.current.precisionExit).toEqual(precisionExit);
    expect(result.current.spring).toEqual(spring);
    expect(result.current.springGentle).toEqual(springGentle);
  });

  /* The load-bearing contract: rialto ships to npm and consumers render these
   * components standalone. useUIEnvironment() throws outside a provider, so
   * this hook must NOT use it — throwing would silently convert every
   * component that adopts the hook into a provider-only component. */
  it("does not throw outside a provider, and falls back to the static tokens", () => {
    expect(() => renderHook(() => useMotionPreset())).not.toThrow();
    const { result } = renderHook(() => useMotionPreset());
    expect(result.current.precision).toEqual(precision);
    expect(result.current.precisionExit).toEqual(precisionExit);
    expect(result.current.spring).toEqual(spring);
    expect(result.current.springGentle).toEqual(springGentle);
  });

  it("collapses every preset to an instant transition under reduced motion", () => {
    setDevice({ reducedMotion: true });
    const { result } = renderHook(() => useMotionPreset(), { wrapper: withProvider });
    expect(result.current.precision).toEqual({ duration: 0 });
    expect(result.current.precisionExit).toEqual({ duration: 0 });
    expect(result.current.spring).toEqual({ duration: 0 });
    expect(result.current.springGentle).toEqual({ duration: 0 });
  });

  it("drops spring physics under reduced motion rather than merely shortening them", () => {
    setDevice({ reducedMotion: true });
    const { result } = renderHook(() => useMotionPreset(), { wrapper: withProvider });
    for (const preset of [result.current.spring, result.current.springGentle]) {
      expect(preset).not.toHaveProperty("type");
      expect(preset).not.toHaveProperty("stiffness");
    }
  });

  it("returns game-tuned configs under the game vibe", () => {
    const { result } = renderHook(() => useMotionPreset(), {
      wrapper: ({ children }) => <RialtoProvider vibe="game">{children}</RialtoProvider>,
    });
    expect(result.current.precision).not.toEqual(precision);
    expect(result.current.spring).not.toEqual(spring);
    expect(result.current.springGentle).not.toEqual(springGentle);
  });

  /* The two channels must speak the same language: a JS-driven transition and
   * a CSS-driven one under the same vibe should not disagree about how fast
   * "standard" is. */
  it("keeps the JS channel in step with the game preset's CSS duration scale", () => {
    const { result } = renderHook(() => useMotionPreset(), {
      wrapper: ({ children }) => <RialtoProvider vibe="game">{children}</RialtoProvider>,
    });
    const cssStandard = Number(String(vibes.game["--rialto-duration-standard"]).replace("s", ""));
    const cssFast = Number(String(vibes.game["--rialto-duration-fast"]).replace("s", ""));
    expect(result.current.precision).toMatchObject({ duration: cssStandard });
    expect(result.current.precisionExit).toMatchObject({ duration: cssFast });
  });

  it("lets reduced motion win over the game vibe", () => {
    setDevice({ reducedMotion: true });
    const { result } = renderHook(() => useMotionPreset(), {
      wrapper: ({ children }) => <RialtoProvider vibe="game">{children}</RialtoProvider>,
    });
    expect(result.current.precision).toEqual({ duration: 0 });
    expect(result.current.spring).toEqual({ duration: 0 });
  });

  it("honours reduced motion even with no provider in the tree", () => {
    setDevice({ reducedMotion: true });
    const { result } = renderHook(() => useMotionPreset());
    expect(result.current.precision).toEqual({ duration: 0 });
  });
  /* The deepened interface: every field the hook returns is ready to hand to
   * framer-motion, so reduced motion is resolved here — once — and no caller
   * builds its own fallback. `tilt` is the documented exception (a useSpring
   * config has no instant form; useTilt switches off at the source instead). */
  it("returns zero duration for every transition field under reduced motion", () => {
    setDevice({ reducedMotion: true });
    const { result } = renderHook(() => useMotionPreset());
    const { reduced, tilt: _tilt, boop: boopHover, ...transitions } = result.current;
    expect(reduced).toBe(true);
    expect(Object.keys(transitions).length).toBeGreaterThan(0);
    for (const transition of Object.values(transitions)) {
      expect(transition).toEqual({ duration: 0 });
    }
    expect(boopHover).toEqual({ scale: 1, transition: { duration: 0 } });
  });

  it("returns the boop hover target and reports full motion by default", () => {
    const { result } = renderHook(() => useMotionPreset());
    expect(result.current.reduced).toBe(false);
    expect(result.current.boop).toEqual({ scale: boop.scale, transition: boop.transition });
  });
});

describe("useStaticReducedMotion", () => {
  it("stays true only while reduced motion was active at mount and remains active", () => {
    const { result, rerender } = renderHook(({ reduced }) => useStaticReducedMotion(reduced), {
      initialProps: { reduced: true },
    });
    expect(result.current).toBe(true);
    rerender({ reduced: false });
    expect(result.current).toBe(false);
    rerender({ reduced: true });
    expect(result.current).toBe(true);
  });

  it("never activates mid-mount when motion was enabled at mount", () => {
    const { result, rerender } = renderHook(({ reduced }) => useStaticReducedMotion(reduced), {
      initialProps: { reduced: false },
    });
    expect(result.current).toBe(false);
    rerender({ reduced: true });
    expect(result.current).toBe(false);
  });
});
