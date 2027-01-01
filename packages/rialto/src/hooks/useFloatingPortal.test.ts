import { renderHook, cleanup } from "@testing-library/react";
import { describe, it, expect, afterEach } from "vitest";
import { createElement, type ReactNode } from "react";
import { useFloatingPortal } from "./useFloatingPortal";
import { DialogLayerContext } from "../components/Dialog/DialogLayerContext";

/**
 * The hook's effect is keyed on `[anchorRef]`, so the object identity must be
 * stable across renders — a fresh literal each render would re-run the effect.
 */
function refTo(el: HTMLElement | null) {
  return { current: el };
}

function mount(html: string, selector: string) {
  document.body.innerHTML = html;
  const el = document.body.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`fixture selector "${selector}" matched nothing`);
  return el;
}

function withDialogLayer(layer: HTMLElement | null) {
  function Wrapper({ children }: { children: ReactNode }) {
    return createElement(DialogLayerContext.Provider, { value: layer }, children);
  }
  return Wrapper;
}

describe("useFloatingPortal", () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
  });

  it("falls back to document.body and 'ltr' with no [data-theme] ancestor and no Dialog", () => {
    const el = mount(`<div><span id="anchor"></span></div>`, "#anchor");
    const { result } = renderHook(() => useFloatingPortal(refTo(el)));

    expect(result.current.portalTarget).toBe(document.body);
    expect(result.current.dir).toBe("ltr");
  });

  it("mounts at the nearest [data-theme] ancestor", () => {
    const el = mount(`<div data-theme="dark"><span id="anchor"></span></div>`, "#anchor");
    const provider = el.parentElement;
    const { result } = renderHook(() => useFloatingPortal(refTo(el)));

    expect(result.current.portalTarget).toBe(provider);
  });

  it("falls back to document.body when the only [data-theme] ancestor is <html>", () => {
    document.documentElement.setAttribute("data-theme", "dark");
    try {
      const el = mount(`<div><span id="anchor"></span></div>`, "#anchor");
      const { result } = renderHook(() => useFloatingPortal(refTo(el)));

      expect(result.current.portalTarget).toBe(document.body);
    } finally {
      document.documentElement.removeAttribute("data-theme");
    }
  });

  it("joins the dialog layer and leaves dir undefined when inside a Dialog", () => {
    const el = mount(`<div data-theme="dark"><span id="anchor"></span></div>`, "#anchor");
    const layer = document.createElement("div");
    const { result } = renderHook(() => useFloatingPortal(refTo(el)), {
      wrapper: withDialogLayer(layer),
    });

    expect(result.current.portalTarget).toBe(layer);
    expect(result.current.dir).toBeUndefined();
  });

  it("reads 'rtl' from the anchor's resolved direction outside a Dialog", () => {
    const el = mount(`<div dir="rtl"><span id="anchor"></span></div>`, "#anchor");
    const { result } = renderHook(() => useFloatingPortal(refTo(el)));

    expect(result.current.dir).toBe("rtl");
  });

  it("does not throw and falls back to document.body when anchorRef.current is null", () => {
    const { result } = renderHook(() => useFloatingPortal(refTo(null)));

    expect(result.current.portalTarget).toBe(document.body);
    expect(result.current.dir).toBeUndefined();
  });
});
