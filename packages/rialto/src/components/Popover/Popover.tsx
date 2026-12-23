import {
  useState,
  useRef,
  useCallback,
  useContext,
  useId,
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
import { useFocusTrap } from "../../hooks/useFocusTrap";
import { useEscapeKey } from "../../hooks/useEscapeKey";
import { useDismiss } from "../../hooks/useDismiss";
import { useLayerFloating, placePopover } from "../../hooks/useLayerFloating";
import { cn } from "../../utils/class-composer";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { DialogLayerContext } from "../Dialog/DialogLayerContext";
import styles from "./Popover.module.css";

/* ── Types ───────────────────────────────────── */
type Placement = "top" | "bottom" | "left" | "right";

/**
 * A click-triggered floating panel positioned relative to its trigger element.
 * Use for interactive content like forms, filters, or rich controls that need
 * to stay anchored to a specific UI element. Closes on outside click or Escape.
 *
 * Not for: a list of actions (use DropdownMenu) or a plain text hint (use Tooltip).
 * @example
 * <Popover trigger={<Button>Options</Button>} placement="bottom" title="Filter">
 *   <p>Popover content here</p>
 * </Popover>
 * @keyboard Enter / Space - Opens or closes from the trigger
 * @keyboard Escape - Closes the panel
 * @keyboard Tab / Shift+Tab - Cycles within the panel
 * @keyboard focus - Moves into the panel on open, returns to the trigger on close
 * @invalid `open` without `onOpenChange`: the panel cannot be closed or toggled.
 */
export interface PopoverProps {
  /** The trigger element — click opens the popover */
  trigger: ReactElement;
  /** Optional title shown in the header */
  title?: string;
  /** Popover body content */
  children: ReactNode;
  /** Placement relative to trigger */
  placement?: Placement;
  /**
   * Controlled open state. When provided, the parent owns open/close and must
   * update it in response to `onOpenChange`. Omit for uncontrolled behaviour.
   */
  open?: boolean;
  /** Called with the requested next state on every open/close attempt (trigger, Escape, outside click, close button). */
  onOpenChange?: (open: boolean) => void;
  className?: string;
  /**
   * Paint the opaque elevated surface instead of translucent glass. For a panel of form controls
   * over a busy page (a timeline grid), where the page showing through hurts reading the fields.
   */
  solid?: boolean;
}

/* ── Motion origins per placement ────────────── */
const motionOrigin: Record<Placement, { y?: number; x?: number; scale: number }> = {
  top: { y: 6, scale: 0.96 },
  bottom: { y: -6, scale: 0.96 },
  left: { x: 6, scale: 0.96 },
  right: { x: -6, scale: 0.96 },
};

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
export const Popover = forwardRef<HTMLDivElement, PopoverProps>(function Popover(
  {
    trigger,
    title,
    children,
    placement = "bottom",
    open: openProp,
    onOpenChange,
    className = "",
    solid = false,
  },
  ref
) {
  const [internalOpen, setInternalOpen] = useState(false);
  // Render-time derivation: controlled when `open` is provided.
  const open = openProp ?? internalOpen;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const { messages } = useRialtoLocale();
  const motionPreset = useMotionPreset();
  const shouldReduceMotion = motionPreset.reduced;
  const panelId = useId();
  const titleId = useId();

  const setOpen = useCallback(
    (next: boolean) => {
      if (openProp === undefined) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [openProp, onOpenChange]
  );

  const close = useCallback(() => setOpen(false), [setOpen]);

  // React synthetic events bubble through portals, so a press inside a
  // descendant portaled to document.body (e.g. a Select listbox) reaches this
  // wrapper's onMouseDown even though the DOM node is outside wrapperRef.
  // Remember that native event so the document-level dismiss can skip it.
  const insidePressRef = useRef<Event | null>(null);
  const isPortaledPress = useCallback((e: MouseEvent) => e === insidePressRef.current, []);

  useReturnFocus(open, { preserveMovedFocus: true });
  useEscapeKey(close, open);
  useFocusTrap(panelRef, open);

  // A press inside the panel counts as inside even when the panel is portaled
  // to document.body (outside wrapperRef). The event-identity check still
  // covers a descendant that portals further, such as a Select listbox.
  const isInsideOverlay = useCallback(
    (event: MouseEvent) => {
      if (isPortaledPress(event)) return true;
      const panel = panelRef.current;
      return Boolean(panel?.contains(event.target as Node));
    },
    [isPortaledPress]
  );

  useDismiss(wrapperRef, close, { enabled: open, isInside: isInsideOverlay });

  const origin = motionOrigin[placement];

  // The panel is viewport-fixed and placed from the trigger's viewport rect:
  // placePopover flips to the roomier side, clamps horizontally, and caps
  // max-height so tall content scrolls inside the panel. It is portaled to
  // document.body so a transformed ancestor (Card is a motion element, and an
  // identity transform is still a containing block) cannot shift those
  // viewport coordinates or trap the panel under a later sibling such as the
  // page footer. Inside a Dialog it is lifted into the dialog's layer instead,
  // so it stays in that dialog's focus trap and stacking context. Escape and
  // Tab already stack by open order, so a popover over a Drawer still closes
  // on its own. Imperative style writes (no setState), re-run on resize, on
  // any scroll and when the panel's content grows, so the panel tracks its trigger.
  const dialogLayer = useContext(DialogLayerContext);
  // Outside a dialog the panel leaves the trigger's subtree, so it would lose
  // what the subtree supplies: RialtoProvider's wrapper (theme + vibe/reduced-
  // data/reduced-motion variables) and any [dir] ancestor. Portal into that
  // provider wrapper when one exists (it is untransformed), else document.body,
  // and copy the trigger's resolved direction onto the panel.
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [dir, setDir] = useState<"ltr" | "rtl" | undefined>(undefined);
  useLayoutEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const provider = el.parentElement?.closest<HTMLElement>("[data-theme]") ?? null;
    setHost(provider === document.documentElement ? null : provider);
    setDir(getComputedStyle(el).direction === "rtl" ? "rtl" : "ltr");
  }, [open]);
  const portalTarget =
    dialogLayer ?? host ?? (typeof document === "undefined" ? null : document.body);
  const place = useMemo(() => placePopover(placement), [placement]);
  useLayerFloating(open, wrapperRef, panelRef, place);

  const panelNode = (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={panelRef}
          id={panelId}
          dir={dialogLayer ? undefined : dir}
          className={cn(styles.panel, styles[placement], (dialogLayer || solid) && styles.floating)}
          role="dialog"
          aria-modal="true"
          aria-labelledby={title ? titleId : undefined}
          aria-label={title ? undefined : messages.popover}
          initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, ...origin }}
          animate={{ opacity: 1, y: 0, x: 0, scale: 1 }}
          exit={
            shouldReduceMotion
              ? { opacity: 0, transition: motionPreset.precisionExit }
              : { opacity: 0, ...origin, transition: motionPreset.precisionExit }
          }
          transition={motionPreset.springGentle}
        >
          {title && (
            <div className={styles.header}>
              <span id={titleId} className={styles.title}>
                {title}
              </span>
              <button
                type="button"
                className={styles.close}
                onClick={close}
                aria-label={messages.close}
                data-focus-trap-skip-initial="true"
              >
                <svg
                  width="10"
                  height="10"
                  viewBox="0 0 10 10"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M1 1l8 8M9 1l-8 8" />
                </svg>
              </button>
            </div>
          )}
          <div className={styles.body}>{children}</div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  return (
    <div
      role="presentation"
      ref={mergeRefs(ref, wrapperRef)}
      className={cn(styles.wrapper, className)}
      onMouseDown={(e) => {
        insidePressRef.current = e.nativeEvent;
      }}
    >
      {/* Trigger — ARIA attributes injected onto the trigger element itself */}
      <div
        role="presentation"
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            // preventDefault suppresses the native click (no double toggle). For a
            // native <button> re-dispatch it once so the consumer's onClick fires
            // on keyboard activation; it bubbles to the toggle above.
            e.preventDefault();
            const button = (e.target as Element).closest("button");
            if (button) button.click();
            else setOpen(!open);
          }
        }}
      >
        {cloneElement(trigger as React.ReactElement<Record<string, unknown>>, {
          "aria-haspopup": "dialog",
          "aria-expanded": open,
          "aria-controls": panelId,
        })}
      </div>

      {/* Panel */}
      {portalTarget ? createPortal(panelNode, portalTarget) : panelNode}
    </div>
  );
});

Popover.displayName = "Popover";
