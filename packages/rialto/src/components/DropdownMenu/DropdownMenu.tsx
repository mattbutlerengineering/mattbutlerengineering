import {
  useState,
  useRef,
  useId,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  forwardRef,
  cloneElement,
  type ForwardedRef,
  type ReactNode,
  type ReactElement,
} from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { useReturnFocus } from "../../hooks/useReturnFocus";
import { useEscapeKey } from "../../hooks/useEscapeKey";
import { useDismiss } from "../../hooks/useDismiss";
import { usePointerActivation } from "../../hooks/usePointerActivation";
import { useLayerFloating, placeMenu } from "../../hooks/useLayerFloating";
import { useShiftIntoViewport } from "../../hooks/useShiftIntoViewport";
import { DialogLayerContext } from "../Dialog/DialogLayerContext";
import { cn } from "../../utils/class-composer";
import styles from "./DropdownMenu.module.css";

/* ── Types ───────────────────────────────────── */
/**
 * An actionable item entry within a dropdown menu.
 * Set `destructive` to visually flag dangerous actions like deletion.
 */
interface MenuItemDef {
  type?: "item";
  id: string;
  /** A string, or any node (e.g. text wrapped in `<span lang>`). */
  label: ReactNode;
  icon?: ReactNode;
  /** Keyboard shortcut hint displayed on the right side of the item */
  shortcut?: string;
  disabled?: boolean;
  /** Renders the item in a warning/error style to flag dangerous actions */
  destructive?: boolean;
  onSelect?: () => void;
}

/** A visual separator between groups of menu items. */
interface MenuDividerDef {
  type: "divider";
}

/** A non-interactive section heading rendered above a group of items. */
interface MenuLabelDef {
  type: "label";
  label: string;
}

/** A discriminated union of all possible entries in a dropdown menu. */
type MenuEntry = MenuItemDef | MenuDividerDef | MenuLabelDef;

/**
 * A click-triggered dropdown menu for presenting a list of actions.
 * Supports keyboard navigation (ArrowDown, Enter, and Space open from the
 * trigger onto the first enabled item; arrows, Home/End, Enter, and Escape
 * operate the open menu),
 * item icons, shortcut hints, dividers, section labels, and destructive items.
 *
 * Not for: picking a form value (use Select) or right-click actions (use ContextMenu).
 * @example
 * <DropdownMenu
 *   trigger={<Button>Actions</Button>}
 *   items={[
 *     { id: "edit", label: "Edit", onSelect: handleEdit },
 *     { type: "divider" },
 *     { id: "delete", label: "Delete", destructive: true, onSelect: handleDelete },
 *   ]}
 * />
 * @keyboard Enter / Space / ArrowDown - Opens the menu from the trigger
 * @keyboard ArrowDown / ArrowUp - Moves through the items, wrapping
 * @keyboard Home / End - Moves to the first or last item
 * @keyboard Enter / Space - Chooses the focused item
 * @keyboard Escape - Closes the menu
 * @keyboard Tab - Closes the menu and moves on
 * @keyboard focus - Moves to the first item on open, returns to the trigger on close
 */
export interface DropdownMenuProps {
  /**
   * The trigger element — rendered as-is, click opens the menu.
   * Give icon-only triggers a descriptive `aria-label`; the menu is named from the trigger.
   */
  trigger: ReactElement;
  /** Menu entries: items, dividers, labels */
  items: MenuEntry[];
  /** Align dropdown to left (default) or right edge of trigger */
  align?: "left" | "right";
  /** Open below the trigger (default) or above it — use `top` for triggers pinned to the bottom of a container */
  side?: "bottom" | "top";
}

/* ── Helpers ─────────────────────────────────── */
function isItem(entry: MenuEntry): entry is MenuItemDef {
  return !entry.type || entry.type === "item";
}

/** Bundlers replace `process.env.NODE_ENV`; declared locally because rialto does not load Node types. */
declare const process: { env: { NODE_ENV?: string } } | undefined;

function triggerAccessibleName(el: HTMLElement): string {
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    const fromIds = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (fromIds) return fromIds;
  }
  const ariaLabel = el.getAttribute("aria-label")?.trim();
  if (ariaLabel) return ariaLabel;
  const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
  if (text) return text;
  const title = el.getAttribute("title")?.trim();
  if (title) return title;
  return el.querySelector("img[alt]")?.getAttribute("alt")?.trim() ?? "";
}

function isMeaningfulAccessibleName(name: string): boolean {
  return /[\p{L}\p{N}]/u.test(name);
}

/* ── Ref merge helper ────────────────────────── */
function mergeRefs<T>(...refs: (ForwardedRef<T> | React.RefObject<T | null>)[]) {
  return (node: T | null) => {
    for (const ref of refs) {
      if (typeof ref === "function") {
        ref(node);
      } else if (ref && typeof ref === "object") {
        (ref as React.MutableRefObject<T | null>).current = node;
      }
    }
  };
}

/* ── Component ──────────────────────────────── */
export const DropdownMenu = forwardRef<HTMLDivElement, DropdownMenuProps>(function DropdownMenu(
  { trigger, items, align = "left", side = "bottom" },
  ref
) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Inside a Dialog the menu is lifted into the dialog's layer so the scrolling
  // body cannot clip it, and placed by the trigger wrapper's viewport rect.
  const dialogLayer = useContext(DialogLayerContext);
  const place = useMemo(() => placeMenu(align, side), [align, side]);
  useLayerFloating(open && dialogLayer !== null, wrapperRef, menuRef, place);
  // A dialog menu is placed by placeMenu, which already clamps to the viewport.
  // On the page, CSS alignment can run the menu off a 375px screen (a
  // right-aligned trigger near the left edge). Shift that one back.
  useShiftIntoViewport(open && dialogLayer === null, menuRef);
  const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const motionPreset = useMotionPreset();
  const menuId = useId();
  const generatedTriggerId = useId();
  const triggerId = (trigger.props as { id?: string }).id ?? generatedTriggerId;
  const shouldReduceMotion = motionPreset.reduced;
  const slide = side === "top" ? 4 : -4;

  const skipReturnFocus = useReturnFocus(open);

  useEffect(() => {
    if (typeof process === "undefined" || process.env.NODE_ENV === "production") return;
    const el = document.getElementById(triggerId);
    if (!el) return;
    if (!isMeaningfulAccessibleName(triggerAccessibleName(el))) {
      console.warn(
        'DropdownMenu: the trigger needs a descriptive accessible name. Icon-only triggers should set aria-label, for example "Actions for FP1 — Fiorano".'
      );
    }
  }, [triggerId, trigger]);

  // Flat list of focusable item indices
  const focusableIndices = items.reduce<number[]>((acc, entry, i) => {
    if (isItem(entry) && !entry.disabled) acc.push(i);
    return acc;
  }, []);

  const close = useCallback(() => {
    setOpen(false);
    setActiveIndex(-1);
  }, []);

  useEscapeKey(close, open);

  // The menu may be portaled out of the wrapper; a press on it is still inside.
  const isMenuPress = useCallback(
    (e: MouseEvent) => !!menuRef.current?.contains(e.target as Node),
    []
  );
  useDismiss(wrapperRef, close, { enabled: open, isInside: isMenuPress });
  const { hasPointerMoved, resetPointerMovement } = usePointerActivation(open);

  // Focus active item — useLayoutEffect so it fires before framer-motion
  // mounts AnimatePresence children and populates refs
  useLayoutEffect(() => {
    if (open && activeIndex >= 0) {
      itemRefs.current.get(activeIndex)?.focus();
    }
  }, [open, activeIndex]);

  function handleTriggerClick() {
    if (open) {
      close();
    } else {
      setOpen(true);
      setActiveIndex(focusableIndices[0] ?? -1);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    resetPointerMovement();
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setOpen(true);
        setActiveIndex(focusableIndices[0] ?? -1);
      }
      return;
    }

    const currentPos = focusableIndices.indexOf(activeIndex);

    switch (e.key) {
      case "ArrowDown": {
        e.preventDefault();
        if (focusableIndices.length === 0) return;
        const next = currentPos < focusableIndices.length - 1 ? currentPos + 1 : 0;
        setActiveIndex(focusableIndices[next]!);
        break;
      }
      case "ArrowUp": {
        e.preventDefault();
        if (focusableIndices.length === 0) return;
        const prev = currentPos > 0 ? currentPos - 1 : focusableIndices.length - 1;
        setActiveIndex(focusableIndices[prev]!);
        break;
      }
      case "Home":
        e.preventDefault();
        if (focusableIndices.length === 0) return;
        setActiveIndex(focusableIndices[0]!);
        break;
      case "End":
        e.preventDefault();
        if (focusableIndices.length === 0) return;
        setActiveIndex(focusableIndices[focusableIndices.length - 1]!);
        break;
      case "Escape":
        e.preventDefault();
        close();
        break;
      case "Tab":
        // ARIA APG: Tab closes the menu and moves on. Park focus on the trigger so the
        // browser's default Tab continues from there (and stays inside any enclosing
        // focus trap), and keep the return-focus restore from undoing that move.
        skipReturnFocus();
        document.getElementById(triggerId)?.focus();
        close();
        break;
      case "Enter":
      case " ": {
        e.preventDefault();
        const entry = items[activeIndex];
        if (entry && isItem(entry) && !entry.disabled) {
          entry.onSelect?.();
          close();
        }
        break;
      }
    }
  }

  const menu = (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={menuRef}
          className={cn(
            styles.menu,
            align === "right" && styles.menuRight,
            dialogLayer && styles.floating
          )}
          id={menuId}
          role="menu"
          data-side={side}
          aria-labelledby={triggerId}
          onKeyDown={handleKeyDown}
          onPointerDown={(e) => {
            // Disabled items use the native disabled attribute, so they never
            // receive the press. The menu still sees it: cancel the default
            // blur and put focus back on the active item.
            if (e.button !== 0) return;
            const target = e.target as Element | null;
            const pressed = target?.closest("button");
            if (pressed?.disabled && menuRef.current?.contains(pressed)) {
              e.preventDefault();
              itemRefs.current.get(activeIndex)?.focus();
            }
          }}
          onPointerUp={(e) => {
            if (e.button !== 0) return;
            const target = e.target as Element | null;
            const pressed = target?.closest("button");
            if (pressed?.disabled && menuRef.current?.contains(pressed)) {
              itemRefs.current.get(activeIndex)?.focus();
            }
          }}
          initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: slide }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={
            shouldReduceMotion
              ? { opacity: 0, transition: motionPreset.precisionExit }
              : { opacity: 0, scale: 0.95, y: slide, transition: motionPreset.precisionExit }
          }
          transition={motionPreset.springGentle}
        >
          {items.map((entry, i) => {
            if (entry.type === "divider") {
              return <div key={`div-${i}`} className={styles.divider} role="separator" />;
            }

            if (entry.type === "label") {
              return (
                <div key={`label-${i}`} className={styles.label} role="presentation">
                  {entry.label}
                </div>
              );
            }

            // Item
            const item = entry as MenuItemDef;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  if (el) itemRefs.current.set(i, el);
                  else itemRefs.current.delete(i);
                }}
                className={cn(styles.item, item.destructive && styles.destructive)}
                role="menuitem"
                disabled={item.disabled}
                data-active={activeIndex === i}
                tabIndex={-1}
                onMouseDown={(e) => {
                  // Native disabled buttons cannot take focus, so the press
                  // blurs the active item and keyboard navigation dies while
                  // the menu stays open. Keep focus where it is.
                  if (item.disabled) e.preventDefault();
                }}
                onClick={() => {
                  if (!item.disabled) {
                    item.onSelect?.();
                    close();
                  }
                }}
                onMouseEnter={() => {
                  if (!item.disabled && hasPointerMoved()) setActiveIndex(i);
                }}
              >
                {item.icon && <span className={styles.icon}>{item.icon}</span>}
                {item.label}
                {item.shortcut && <span className={styles.shortcut}>{item.shortcut}</span>}
              </button>
            );
          })}
        </motion.div>
      )}
    </AnimatePresence>
  );

  return (
    <div ref={mergeRefs(ref, wrapperRef)} className={styles.wrapper}>
      {/* Trigger — ARIA attributes injected onto the trigger element itself */}
      <div
        role="presentation"
        onClick={handleTriggerClick}
        onKeyDown={(e) => {
          if (!open && (e.key === "Enter" || e.key === " ")) {
            // preventDefault suppresses the native click (no double toggle). For a
            // native <button> re-dispatch it once so the consumer's onClick fires
            // on keyboard activation; it bubbles to handleTriggerClick above.
            e.preventDefault();
            const button = (e.target as Element).closest("button");
            if (button) button.click();
            else handleTriggerClick();
            return;
          }
          // ArrowDown while closed opens onto the first enabled item (APG menu
          // button). It is not activation, so it does not synthesize a click —
          // Enter/Space already do, and a consumer such as TableStatusMenu turns
          // ArrowDown into its own click. A disabled <button> stays shut:
          // browsers never deliver the key, and a synthetic event must not open
          // it either. ArrowUp is the optional "open on the last item" key;
          // this menu's closed opener set is ArrowDown, Enter, and Space only,
          // the same set handleKeyDown already uses when the menu is closed.
          if (!open && e.key === "ArrowDown") {
            const button = (e.target as Element).closest("button");
            if (button?.disabled) return;
            handleKeyDown(e);
            return;
          }
          if (open) {
            handleKeyDown(e);
          }
        }}
      >
        {cloneElement(trigger as React.ReactElement<Record<string, unknown>>, {
          id: triggerId,
          "aria-haspopup": "menu",
          "aria-expanded": open,
          "aria-controls": open ? menuId : undefined,
        })}
      </div>

      {/* Menu */}
      {dialogLayer ? createPortal(menu, dialogLayer) : menu}
    </div>
  );
});

DropdownMenu.displayName = "DropdownMenu";
