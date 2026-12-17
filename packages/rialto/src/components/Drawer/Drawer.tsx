import React, { useEffect, useId, useRef, forwardRef, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { useDirection } from "../../hooks/useDirection";
import { useReturnFocus } from "../../hooks/useReturnFocus";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import { useEscapeKey } from "../../hooks/useEscapeKey";
import { Heading } from "../Heading/Heading";
import { cn, variantClass } from "../../utils/class-composer";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { useDrawerResize } from "./useDrawerResize";
import styles from "./Drawer.module.css";

/* ── Types ───────────────────────────────────── */
/**
 * A slide-out panel that enters from an edge of the viewport over a backdrop.
 * Use for secondary content, forms, or detail views that should not fully replace the page.
 * Locks body scroll while open and closes on Escape or backdrop click.
 *
 * Not for: a short decision that must interrupt (use Dialog or ConfirmDialog).
 * @example
 * <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} title="Settings" side="right">
 *   <p>Drawer body content</p>
 * </Drawer>
 * @keyboard Escape - Closes the drawer
 * @keyboard Tab / Shift+Tab - Cycles within the drawer
 * @keyboard focus - Moves into the drawer on open, returns to the trigger on close
 */
export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children: ReactNode;
  /** Content rendered below the body in a fixed footer area */
  footer?: ReactNode;
  /** Which edge the drawer slides from */
  side?: "right" | "left" | "bottom";
  /**
   * Panel width/height. `compact` is a sheet that sits beside a working
   * surface rather than replacing it: bottom `min(40vh, 240px)`,
   * right/left `min(320px, calc(100vw - 48px))`.
   */
  size?: "default" | "wide" | "full" | "compact";
  /**
   * Opts a right/left drawer into a drag handle on its inner edge (arrow keys step 16px, Home
   * and End jump to the limits, double-click resets). The value is the localStorage key that
   * keeps the width per browser. Width runs from 320px to `min(720px, 60vw)`; below 600px
   * viewport width the drawer keeps its fixed width and shows no handle.
   */
  resizableStorageKey?: string;
}

/* ── Slide direction helpers ──────────────────── */
function getSlideVariants(side: "right" | "left" | "bottom", isRtl: boolean) {
  // In RTL, inline-end (right) is physically left and vice versa,
  // so the slide direction must flip for left/right sides.
  const flipX = isRtl;
  const variants = {
    right: { x: flipX ? "-100%" : "100%" },
    left: { x: flipX ? "100%" : "-100%" },
    bottom: { y: "100%" },
  } as const;
  return variants[side];
}

const slideOpen = {
  right: { x: 0 },
  left: { x: 0 },
  bottom: { y: 0 },
} as const;

/** Read by Toast.module.css: the open drawer's footer height. */
const FOOTER_BLOCK_SIZE = "--rialto-drawer-footer-block-size";

/* ── Component ──────────────────────────────── */
export const Drawer = forwardRef<HTMLDivElement, DrawerProps>(function Drawer(
  {
    open,
    onClose,
    title,
    description,
    children,
    footer,
    side = "right",
    size = "default",
    resizableStorageKey,
  },
  ref
) {
  const { messages } = useRialtoLocale();
  const motionPreset = useMotionPreset();
  const shouldReduceMotion = motionPreset.reduced;
  const anchorRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const dir = useDirection(anchorRef);
  const titleId = useId();
  const descriptionId = useId();

  useReturnFocus(open);
  useEscapeKey(onClose, open);

  /* ── Body scroll lock ────────────────────── */
  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  /* ── Footer height, for toasts ───────────── */
  // Toast.module.css lifts toasts above this footer where the drawer covers their corner, so a
  // toast never sits over the drawer's title, close button or actions.
  const footerRef = useRef<HTMLDivElement>(null);
  const hasFooter = Boolean(footer);
  useEffect(() => {
    const node = footerRef.current;
    if (!open || !node) return;
    const root = document.documentElement;
    const publish = () =>
      root.style.setProperty(FOOTER_BLOCK_SIZE, `${node.getBoundingClientRect().height}px`);
    publish();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publish);
    observer?.observe(node);
    return () => {
      observer?.disconnect();
      root.style.removeProperty(FOOTER_BLOCK_SIZE);
    };
  }, [open, hasFooter]);

  useFocusTrap(panelRef, open);

  const resize = useDrawerResize({
    open,
    side,
    dir,
    storageKey: resizableStorageKey,
    panelRef,
  });

  const panelClasses = cn(styles.panel, styles[side], variantClass(styles, size, "default"));

  const slideHidden = getSlideVariants(side, dir === "rtl");
  const panelInitial = shouldReduceMotion ? {} : slideHidden;
  const panelAnimate = shouldReduceMotion ? {} : slideOpen[side];
  const panelExit = shouldReduceMotion ? {} : slideHidden;
  const panelTransition = motionPreset.spring;

  return (
    <>
      {/* Hidden anchor for direction detection (always in DOM) */}
      <div ref={anchorRef} style={{ display: "none" }} />
      <AnimatePresence>
        {open && (
          <>
            {/* Backdrop */}
            <motion.div
              className={styles.overlay}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={motionPreset.spring}
              onClick={onClose}
            />

            {/* Panel */}
            <motion.div
              ref={(node) => {
                (panelRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
                if (typeof ref === "function") ref(node);
                else if (ref) ref.current = node;
              }}
              className={panelClasses}
              // Read by Toast.module.css, which moves toasts beside an open end-side drawer.
              data-rialto-drawer={`${side}-${size}`}
              role="dialog"
              aria-modal="true"
              aria-labelledby={title ? titleId : undefined}
              aria-label={title ? undefined : messages.drawer}
              aria-describedby={description ? descriptionId : undefined}
              initial={panelInitial}
              animate={panelAnimate}
              exit={panelExit}
              transition={panelTransition}
              style={resize.width === null ? undefined : { width: `${resize.width}px` }}
            >
              {resize.enabled && (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={messages.resizeDrawer}
                  aria-valuemin={resize.valueMin}
                  aria-valuemax={resize.valueMax}
                  aria-valuenow={resize.valueNow}
                  // A focusable separator is an interactive widget (WAI-ARIA window splitter).
                  // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                  tabIndex={0}
                  className={cn(
                    styles.resizeHandle,
                    side === "right" ? styles.resizeStart : styles.resizeEnd
                  )}
                  {...resize.handlers}
                />
              )}
              {/* Header */}
              {(title || description) && (
                <div className={styles.header}>
                  <div className={styles.headerContent}>
                    {title && (
                      <Heading level={2} size={5} id={titleId} className={styles.title}>
                        {title}
                      </Heading>
                    )}
                    {description && (
                      <p id={descriptionId} className={styles.description}>
                        {description}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    className={styles.close}
                    onClick={onClose}
                    aria-label={messages.close}
                    data-focus-trap-skip-initial="true"
                  >
                    <svg className={styles.closeIcon} viewBox="0 0 14 14" aria-hidden="true">
                      <line x1="3" y1="3" x2="11" y2="11" />
                      <line x1="11" y1="3" x2="3" y2="11" />
                    </svg>
                  </button>
                </div>
              )}

              {/* Body */}
              <div className={styles.body}>{children}</div>

              {/* Footer */}
              {footer && (
                <div ref={footerRef} className={styles.footer}>
                  {footer}
                </div>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
});

Drawer.displayName = "Drawer";
