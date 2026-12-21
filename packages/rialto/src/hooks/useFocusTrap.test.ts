import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, beforeEach } from "vitest";
import type { RefObject } from "react";
import { useFocusTrap } from "./useFocusTrap";

function makePanel(...tagNames: string[]) {
  const panel = document.createElement("div");
  for (const tag of tagNames) {
    const el = document.createElement(tag);
    panel.appendChild(el);
  }
  document.body.appendChild(panel);
  return panel;
}

function makeRef(el: HTMLDivElement) {
  const ref = { current: el };
  return ref as React.RefObject<HTMLDivElement>;
}

function tabKeyDown(shiftKey = false) {
  const e = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
  document.dispatchEvent(e);
  return e;
}

describe("useFocusTrap", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("focuses first focusable element when enabled", () => {
    const panel = makePanel("button", "button");
    const [first] = Array.from(panel.querySelectorAll<HTMLElement>("button"));

    renderHook(() => useFocusTrap(makeRef(panel), true));

    expect(document.activeElement).toBe(first);
  });

  it("does not move focus when disabled", () => {
    const panel = makePanel("button", "button");
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();

    renderHook(() => useFocusTrap(makeRef(panel), false));

    expect(document.activeElement).toBe(outside);
  });

  it("wraps Tab from last element to first", () => {
    const panel = makePanel("button", "button");
    const focusable = Array.from(panel.querySelectorAll<HTMLElement>("button"));
    const [first, last] = focusable;

    renderHook(() => useFocusTrap(makeRef(panel), true));

    // Simulate focus at last element, then Tab
    last!.focus();
    const e = tabKeyDown(false);

    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
  });

  it("wraps Shift+Tab from first element to last", () => {
    const panel = makePanel("button", "button");
    const focusable = Array.from(panel.querySelectorAll<HTMLElement>("button"));
    const [first, last] = focusable;

    renderHook(() => useFocusTrap(makeRef(panel), true));

    // Simulate focus at first element, then Shift+Tab
    first!.focus();
    const e = tabKeyDown(true);

    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
  });

  it("skips an element marked data-focus-trap-skip-initial when choosing initial focus", () => {
    const panel = makePanel("button", "button");
    const focusable = Array.from(panel.querySelectorAll<HTMLElement>("button"));
    const [close, other] = focusable;
    close!.setAttribute("data-focus-trap-skip-initial", "true");

    renderHook(() => useFocusTrap(makeRef(panel), true));

    expect(document.activeElement).toBe(other);
  });

  it("focuses the explicit initialFocus target when provided", () => {
    const panel = makePanel("button", "button", "input");
    const focusable = Array.from(panel.querySelectorAll<HTMLElement>("button, input"));
    const target = focusable[2];
    const initialFocus = { current: target } as RefObject<HTMLElement>;

    renderHook(() => useFocusTrap(makeRef(panel), true, { initialFocus }));

    expect(document.activeElement).toBe(target);
  });

  it("does not intercept Tab when focus is not at boundary", () => {
    const panel = makePanel("button", "button", "button");
    const focusable = Array.from(panel.querySelectorAll<HTMLElement>("button"));
    const middle = focusable[1];

    renderHook(() => useFocusTrap(makeRef(panel), true));

    middle!.focus();
    const e = tabKeyDown(false);

    // No wrapping — Tab on middle should not be prevented
    expect(e.defaultPrevented).toBe(false);
  });

  it("does not throw and leaves focus untouched when all elements are disabled", () => {
    const panel = makePanel("button", "input");
    for (const el of Array.from(panel.children)) {
      el.setAttribute("disabled", "true");
    }
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();

    expect(() => {
      renderHook(() => useFocusTrap(makeRef(panel), true));
    }).not.toThrow();

    expect(document.activeElement).toBe(outside);
  });

  it("skips disabled elements for initial focus and Tab-wrap", () => {
    const panel = makePanel("button", "button", "button");
    const [disabledFirst, enabled, disabledLast] = Array.from(
      panel.querySelectorAll<HTMLElement>("button")
    );
    disabledFirst!.setAttribute("disabled", "true");
    disabledLast!.setAttribute("disabled", "true");

    renderHook(() => useFocusTrap(makeRef(panel), true));

    // Initial focus skips the disabled first element and lands on the only enabled one
    expect(document.activeElement).toBe(enabled);

    // Tab from the enabled (last focusable) element wraps to itself (only enabled element)
    enabled!.focus();
    const e = tabKeyDown(false);

    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(enabled);
  });

  it("traps a focusable element added after the trap activated", () => {
    const panel = makePanel("button", "button");
    const [first] = Array.from(panel.querySelectorAll<HTMLElement>("button"));

    renderHook(() => useFocusTrap(makeRef(panel), true));

    const added = document.createElement("button");
    panel.appendChild(added);

    // Tab from the newly added last element wraps to first
    added.focus();
    const e = tabKeyDown(false);
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
  });

  it("wraps from the new last element after the cached last element is removed", () => {
    const panel = makePanel("button", "button", "button");
    const [first, second, third] = Array.from(panel.querySelectorAll<HTMLElement>("button"));

    renderHook(() => useFocusTrap(makeRef(panel), true));

    third!.remove();
    second!.focus();
    const e = tabKeyDown(false);
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
  });

  describe("stacked traps (two panels enabled at once)", () => {
    function setup() {
      const lower = makePanel("button", "button");
      const top = makePanel("button", "button");
      const lowerHook = renderHook(
        ({ enabled }: { enabled: boolean }) => useFocusTrap(makeRef(lower), enabled),
        { initialProps: { enabled: true } }
      );
      const topHook = renderHook(
        ({ enabled }: { enabled: boolean }) => useFocusTrap(makeRef(top), enabled),
        { initialProps: { enabled: true } }
      );
      return {
        lower: Array.from(lower.querySelectorAll<HTMLElement>("button")),
        top: Array.from(top.querySelectorAll<HTMLElement>("button")),
        lowerHook,
        topHook,
      };
    }

    it("leaves Tab alone from the top panel's first element", () => {
      const { top } = setup();
      top[0]!.focus();
      const e = tabKeyDown(false);
      expect(e.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(top[0]);
    });

    it("wraps within the top panel from its last element", () => {
      const { top } = setup();
      top[1]!.focus();
      const e = tabKeyDown(false);
      expect(e.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(top[0]);
    });

    it("lets the lower trap act again once the top trap is disabled", () => {
      const { lower, topHook } = setup();
      act(() => {
        topHook.rerender({ enabled: false });
      });
      lower[1]!.focus();
      const e = tabKeyDown(false);
      expect(e.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(lower[0]);
    });

    it("keeps the top trap when the lower trap is disabled first", () => {
      const { top, lowerHook } = setup();
      act(() => {
        lowerHook.rerender({ enabled: false });
      });
      top[1]!.focus();
      const e = tabKeyDown(false);
      expect(e.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(top[0]);
    });
  });

  it("does not wrap from a newly disabled stale last element", () => {
    const panel = makePanel("button", "button", "button");
    const [first, second, third] = Array.from(panel.querySelectorAll<HTMLElement>("button"));

    renderHook(() => useFocusTrap(makeRef(panel), true));

    third!.setAttribute("disabled", "true");
    second!.focus();
    const e = tabKeyDown(false);
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
  });

  it("pulls focus back to the first element on Tab when focus is outside the panel", () => {
    const panel = makePanel("button", "button");
    const [first] = Array.from(panel.querySelectorAll<HTMLElement>("button"));
    renderHook(() => useFocusTrap(makeRef(panel), true));

    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();

    const e = tabKeyDown(false);
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
  });

  it("pulls focus to the last element on Shift+Tab when focus is outside the panel", () => {
    const panel = makePanel("button", "button");
    const [, last] = Array.from(panel.querySelectorAll<HTMLElement>("button"));
    renderHook(() => useFocusTrap(makeRef(panel), true));

    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();
    const e = tabKeyDown(true);
    expect(e.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
  });

  it("cleans up listeners when disabled", () => {
    const panel = makePanel("button", "button");
    const focusable = Array.from(panel.querySelectorAll<HTMLElement>("button"));
    const [, last] = focusable;

    const { rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useFocusTrap(makeRef(panel), enabled),
      { initialProps: { enabled: true } }
    );

    // Disable the trap
    act(() => {
      rerender({ enabled: false });
    });

    // Tab from last should NOT be intercepted after disabling
    last!.focus();
    const e = tabKeyDown(false);
    expect(e.defaultPrevented).toBe(false);
  });

  describe("skips elements a user cannot Tab to", () => {
    it("ignores a hidden last control when wrapping Tab", () => {
      const panel = makePanel("button", "button", "button");
      const [first, last, hiddenLast] = Array.from(panel.querySelectorAll<HTMLElement>("button"));
      hiddenLast!.hidden = true;

      renderHook(() => useFocusTrap(makeRef(panel), true));

      last!.focus();
      const e = tabKeyDown(false);

      expect(e.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(first);
    });

    it("ignores a control inside a display:none ancestor", () => {
      const panel = makePanel("button", "div");
      const [first] = Array.from(panel.querySelectorAll<HTMLElement>("button"));
      const collapsed = panel.querySelector("div") as HTMLElement;
      collapsed.style.display = "none";
      const inner = document.createElement("button");
      collapsed.appendChild(inner);

      renderHook(() => useFocusTrap(makeRef(panel), true));

      first!.focus();
      const e = tabKeyDown(false);

      expect(e.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(first);
    });

    it("ignores an inert subtree", () => {
      const panel = makePanel("button", "div");
      const [first] = Array.from(panel.querySelectorAll<HTMLElement>("button"));
      const inertWrap = panel.querySelector("div") as HTMLElement;
      inertWrap.setAttribute("inert", "");
      inertWrap.appendChild(document.createElement("button"));

      renderHook(() => useFocusTrap(makeRef(panel), true));

      first!.focus();
      tabKeyDown(false);

      expect(document.activeElement).toBe(first);
    });

    it("ignores buttons and links removed from the Tab order with tabindex=-1", () => {
      const panel = makePanel("button", "button", "button");
      const [first, last, roving] = Array.from(panel.querySelectorAll<HTMLElement>("button"));
      roving!.setAttribute("tabindex", "-1");

      renderHook(() => useFocusTrap(makeRef(panel), true));

      last!.focus();
      const e = tabKeyDown(false);

      expect(e.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(first);
    });

    it("ignores input[type=hidden]", () => {
      const panel = makePanel("button", "input");
      const [first] = Array.from(panel.querySelectorAll<HTMLElement>("button"));
      (panel.querySelector("input") as HTMLInputElement).type = "hidden";

      renderHook(() => useFocusTrap(makeRef(panel), true));

      first!.focus();
      const e = tabKeyDown(false);

      expect(e.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(first);
    });

    it("falls back to a skipped element when every reachable control is marked skip-initial", () => {
      const panel = makePanel("button", "button");
      const [first, second] = Array.from(panel.querySelectorAll<HTMLElement>("button"));
      first!.setAttribute("data-focus-trap-skip-initial", "true");
      second!.hidden = true;

      renderHook(() => useFocusTrap(makeRef(panel), true));

      expect(document.activeElement).toBe(first);
    });

    it("skips scanning sibling controls on mount when explicit initialFocus is provided", () => {
      const panel = makePanel("button", "button", "button");
      const buttons = Array.from(panel.querySelectorAll<HTMLElement>("button"));
      const spy = vi.spyOn(window, "getComputedStyle");
      try {
        renderHook(() =>
          useFocusTrap(makeRef(panel), true, {
            initialFocus: { current: buttons[2]! },
          })
        );
        expect(document.activeElement).toBe(buttons[2]);
        expect(spy).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });

    it("caches shared ancestor display checks across focusable controls on Tab", () => {
      const panel = document.createElement("div");
      const container = document.createElement("div");
      const inner = document.createElement("div");
      const buttons: HTMLElement[] = [];
      for (let i = 0; i < 6; i += 1) {
        const btn = document.createElement("button");
        inner.appendChild(btn);
        buttons.push(btn);
      }
      container.appendChild(inner);
      panel.appendChild(container);
      document.body.appendChild(panel);

      renderHook(() => useFocusTrap(makeRef(panel), true));

      const spy = vi.spyOn(window, "getComputedStyle");
      try {
        buttons[buttons.length - 1]!.focus();
        tabKeyDown(false);
        const containerCalls = spy.mock.calls.filter(([el]) => el === container).length;
        const innerCalls = spy.mock.calls.filter(([el]) => el === inner).length;
        expect(containerCalls).toBe(1);
        expect(innerCalls).toBe(1);
      } finally {
        spy.mockRestore();
      }
    });
  });
});
