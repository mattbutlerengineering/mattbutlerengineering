import { useEffect, type RefObject } from "react";

/**
 * Selector for all keyboard-focusable elements.
 * Used by Dialog, Drawer, and CommandPalette to query trap candidates.
 */
export const FOCUSABLE_SELECTOR = [
  'button:not(:disabled):not([tabindex="-1"])',
  '[href]:not([tabindex="-1"])',
  'input:not(:disabled):not([type="hidden"]):not([tabindex="-1"])',
  'select:not(:disabled):not([tabindex="-1"])',
  'textarea:not(:disabled):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

/**
 * True when `node` or an ancestor up to (excluding) `panel` has `display: none`.
 * Results are memoized per `queryTabbable` / `findInitialFocus` scan so shared
 * ancestors are styled once instead of once per focusable descendant.
 */
function hasHiddenDisplay(
  el: HTMLElement,
  panel: HTMLElement,
  cache: Map<HTMLElement, boolean>
): boolean {
  const path: HTMLElement[] = [];
  let hidden = false;
  for (let node: HTMLElement | null = el; node && node !== panel; node = node.parentElement) {
    const cached = cache.get(node);
    if (cached !== undefined) {
      hidden = cached;
      break;
    }
    path.push(node);
    if (getComputedStyle(node).display === "none") {
      hidden = true;
      break;
    }
  }
  for (const node of path) cache.set(node, hidden);
  return hidden;
}

/**
 * True when the element is rendered and reachable: not inside a `hidden` or
 * `inert` subtree and not `display: none` / `visibility: hidden`. Hidden
 * controls match {@link FOCUSABLE_SELECTOR} but swallow `focus()`, which would
 * let a Tab wrap land on nothing and focus escape the panel.
 */
function isReachable(
  el: HTMLElement,
  panel: HTMLElement,
  displayCache: Map<HTMLElement, boolean>
): boolean {
  if (el.closest("[hidden], [inert]")) return false;
  if (getComputedStyle(el).visibility === "hidden") return false;
  return !hasHiddenDisplay(el, panel, displayCache);
}

function queryTabbable(panel: HTMLElement): HTMLElement[] {
  const displayCache = new Map<HTMLElement, boolean>();
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) =>
    isReachable(el, panel, displayCache)
  );
}

/**
 * Attribute a panel can put on an element (e.g. a dismiss/Close button) to
 * exclude it from the *initial* focus target. It remains reachable via Tab.
 */
const FOCUS_TRAP_SKIP_INITIAL_ATTR = "data-focus-trap-skip-initial";

export interface UseFocusTrapOptions {
  /** Element to focus when the trap activates, overriding the default candidate. */
  initialFocus?: RefObject<HTMLElement | null>;
}

/**
 * Finds the initial focus target without computing styles for every candidate
 * in the panel: stops at the first reachable element without
 * `data-focus-trap-skip-initial`, falling back to the first reachable element.
 */
function findInitialFocus(
  panel: HTMLElement,
  initialFocus?: RefObject<HTMLElement | null>
): HTMLElement | undefined {
  if (initialFocus?.current) return initialFocus.current;
  const displayCache = new Map<HTMLElement, boolean>();
  let fallback: HTMLElement | undefined;
  for (const el of panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)) {
    if (!isReachable(el, panel, displayCache)) continue;
    if (!el.hasAttribute(FOCUS_TRAP_SKIP_INITIAL_ATTR)) return el;
    fallback ??= el;
  }
  return fallback;
}

/**
 * Panels with an active trap, in activation order. The last entry is the
 * topmost trap; only it handles Tab (a dialog over a drawer, a palette over a dialog).
 */
const activePanels: HTMLElement[] = [];

/**
 * Traps keyboard focus inside a panel element while `enabled` is true.
 *
 * On enable: focuses `options.initialFocus` if provided, else the first
 * focusable descendant that isn't marked `data-focus-trap-skip-initial`
 * (e.g. a dismiss/Close button), falling back to the first focusable element.
 * Tab at last element: wraps to first.
 * Shift+Tab at first element: wraps to last.
 * When several traps are active, only the most recently enabled one acts.
 * On disable / unmount: removes all listeners (no cleanup side-effects on the caller).
 *
 * RIALTO RULE: no setState in this hook — all behavior is imperative (focus + listeners).
 *
 * @example
 * const panelRef = useRef<HTMLDivElement>(null);
 * useFocusTrap(panelRef, isOpen);
 */
export function useFocusTrap(
  panelRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  options?: UseFocusTrapOptions
): void {
  const initialFocus = options?.initialFocus;

  useEffect(() => {
    if (!enabled) return;

    const panel = panelRef.current;
    if (!panel) return;

    findInitialFocus(panel, initialFocus)?.focus();

    activePanels.push(panel);

    const trap = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      // Only the topmost trap acts, so stacked panels don't fight over focus.
      if (panel !== activePanels[activePanels.length - 1]) return;
      // Re-query on every Tab: panels add/remove/disable controls after open,
      // so cached ends go stale and let focus escape.
      const focusable = queryTabbable(panel);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (!active || !panel.contains(active)) {
        // Focus already escaped the panel: pull it back in.
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
        return;
      }
      if (e.shiftKey) {
        if (active === first) {
          e.preventDefault();
          last?.focus();
        }
      } else if (active === last) {
        e.preventDefault();
        first?.focus();
      }
    };

    document.addEventListener("keydown", trap);
    return () => {
      document.removeEventListener("keydown", trap);
      const index = activePanels.lastIndexOf(panel);
      if (index !== -1) activePanels.splice(index, 1);
    };
  }, [enabled, panelRef, initialFocus]);
}
