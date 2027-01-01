import React, {
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  forwardRef,
  type CSSProperties,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useMotionPreset, useStaticReducedMotion } from "../../providers/useMotionPreset";
import { useDirection } from "../../hooks/useDirection";
import { useReturnFocus } from "../../hooks/useReturnFocus";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import { useEscapeKey } from "../../hooks/useEscapeKey";
import { Heading } from "../Heading/Heading";
import { cn, variantClass } from "../../utils/class-composer";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { useDiscardGuard } from "../Dialog/Dialog";
import { DrawerResizeHandle } from "./DrawerResizeHandle.js";
import {
  clampDrawerWidth,
  DEFAULT_DRAWER_WIDTH,
  maxDrawerWidth,
  readDrawerWidth,
  writeDrawerWidth,
} from "./drawer-width.js";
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
 * @keyboard Escape - Closes the drawer, or asks first when `hasUnsavedChanges`
 * @keyboard Tab / Shift+Tab - Cycles within the drawer
 * @keyboard focus - Moves into the drawer on open, returns to the trigger on close
 */
export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  /** Optional icon or mark rendered inline-start of the title. Marked aria-hidden when decorative. */
  icon?: ReactNode;
  /** Optional status content rendered beneath the title inside the header. */
  headerStatus?: ReactNode;
  /** Optional controls rendered inline-end in the header, before the close button. */
  headerActions?: ReactNode;
  /** Highlights the bottom edge of the header with a subtle luminous hairline while active. */
  active?: boolean;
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
  /** Enables resizing for the default end-side drawer on viewports at least 600px wide. */
  resize?: { storageKey: string; label: string };
  /**
   * Presentation mode. `"docked"` renders a non-modal inline-end workspace panel
   * (`role="complementary"`) without backdrop, scroll lock, or focus trap on viewports
   * at least 1024px wide, automatically falling back to `"modal"` on narrower screens.
   */
  mode?: "modal" | "docked";
  /** Optional header action to expand a sidecar drawer into a full-page view. */
  onExpand?: () => void;
  /**
   * The form inside holds something the user would lose. Escape and the backdrop, which are easy to hit
   * by accident, then ask before they close; the close button and the caller's own buttons do not.
   */
  hasUnsavedChanges?: boolean;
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
const RESIZED_WIDTH = "--rialto-drawer-resized-width";

const noViewport = () => 0;
const viewportWidth = () => window.innerWidth;
const noResizeSubscription = () => () => {};

function subscribeToViewport(onResize: () => void) {
  window.addEventListener("resize", onResize);
  return () => window.removeEventListener("resize", onResize);
}

function isIconAccessible(icon: ReactNode): boolean {
  if (!isValidElement<Record<string, unknown>>(icon)) return false;
  if (icon.props["aria-hidden"] === true || icon.props["decorative"] === true) return false;
  const role = icon.props["role"];
  if (typeof role === "string" && role !== "presentation" && role !== "none") return true;
  if (icon.props["aria-label"] || icon.props["aria-labelledby"]) return true;
  if (icon.props["aria-hidden"] === false) return true;
  const typeName =
    typeof icon.type === "function" || typeof icon.type === "object"
      ? (icon.type as { displayName?: string }).displayName
      : undefined;
  return typeName === "AgentMark";
}

/* ── Component ──────────────────────────────── */
export const Drawer = forwardRef<HTMLDivElement, DrawerProps>(function Drawer(
  {
    open,
    onClose,
    title,
    description,
    icon,
    headerStatus,
    headerActions,
    active = false,
    children,
    footer,
    side = "right",
    size = "default",
    resize,
    mode = "modal",
    onExpand,
    hasUnsavedChanges,
  },
  ref
) {
  const { messages } = useRialtoLocale();
  const motionPreset = useMotionPreset();
  const shouldReduceMotion = motionPreset.reduced;
  const useStatic = useStaticReducedMotion(shouldReduceMotion);
  const anchorRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const dir = useDirection(anchorRef);
  const titleId = useId();
  const descriptionId = useId();
  const panelId = useId();
  const resizeKey = side === "right" && size === "default" ? resize?.storageKey : undefined;
  const trackViewport = open && (Boolean(resizeKey) || mode === "docked");
  const viewport = useSyncExternalStore(
    trackViewport ? subscribeToViewport : noResizeSubscription,
    trackViewport ? viewportWidth : noViewport,
    noViewport
  );
  const isDocked = mode === "docked" && side !== "bottom" && viewport >= 1024;
  const [preference, setPreference] = useState(() => ({
    key: resizeKey,
    width: resizeKey ? readDrawerWidth(resizeKey) : null,
  }));
  const [preview, setPreview] = useState<number | null>(null);
  if (preference.key !== resizeKey) {
    setPreference({ key: resizeKey, width: resizeKey ? readDrawerWidth(resizeKey) : null });
    setPreview(null);
  }
  const resizedWidth = preview ?? preference.width;
  const canResize = Boolean(resizeKey) && viewport >= 600;
  const width =
    resizedWidth === null ? DEFAULT_DRAWER_WIDTH : clampDrawerWidth(resizedWidth, viewport);
  const widthOverride = canResize && resizedWidth !== null ? `${width}px` : undefined;
  useEffect(() => {
    if (widthOverride === undefined) return;
    // Toasts live outside the drawer and consume this same width from the root.
    const root = document.documentElement;
    root.style.setProperty("--rialto-toast-drawer-width", widthOverride);
    return () => {
      root.style.removeProperty("--rialto-toast-drawer-width");
    };
  }, [widthOverride]);

  function commitWidth(next: number | null) {
    if (!resizeKey) return;
    const stored = next === null ? null : clampDrawerWidth(next, viewport);
    setPreview(null);
    setPreference({ key: resizeKey, width: stored });
    writeDrawerWidth(resizeKey, stored);
  }

  function closeDrawer() {
    setPreview(null);
    onClose();
  }

  useReturnFocus(open && !isDocked);
  const closeNow = resizeKey ? closeDrawer : onClose;
  const [dismissDrawer, discardQuestion] = useDiscardGuard(open, closeNow, hasUnsavedChanges);
  useEscapeKey(dismissDrawer, open && !isDocked);

  /* ── Body scroll lock ────────────────────── */
  useEffect(() => {
    if (!open || isDocked) return;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open, isDocked]);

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

  useFocusTrap(panelRef, open && !isDocked);

  const panelClasses = cn(
    styles.panel,
    styles[side],
    variantClass(styles, size, "default"),
    isDocked && styles.docked
  );
  const panelRoleProps = isDocked
    ? ({
        role: "complementary",
        "aria-label": title ?? messages.drawer,
        "aria-describedby": description ? descriptionId : undefined,
      } as const)
    : ({
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": title ? titleId : undefined,
        "aria-label": title ? undefined : messages.drawer,
        "aria-describedby": description ? descriptionId : undefined,
      } as const);

  const attachPanelRef = (node: HTMLDivElement | null) => {
    (panelRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  };
  const panelStyle = widthOverride
    ? ({ [RESIZED_WIDTH]: widthOverride } as CSSProperties)
    : undefined;

  const panelBody = (
    <>
      {canResize && resize && (
        <DrawerResizeHandle
          label={resize.label}
          panelId={panelId}
          width={width}
          maxWidth={maxDrawerWidth(viewport)}
          direction={dir === "rtl" ? 1 : -1}
          onPreview={setPreview}
          onCommit={commitWidth}
        />
      )}
      {/* Header */}
      {(title || description || icon || headerStatus || onExpand) && (
        <div
          className={cn(styles.header, active && styles.headerActive)}
          data-active={active ? "true" : undefined}
        >
          {icon && (
            <span
              className={styles.headerIcon}
              aria-hidden={isIconAccessible(icon) ? undefined : true}
            >
              {icon}
            </span>
          )}
          <div className={styles.headerContent}>
            {title && (
              <Heading level={2} size={5} id={titleId} className={styles.title}>
                {title}
              </Heading>
            )}
            {headerStatus && <div className={styles.headerStatus}>{headerStatus}</div>}
            {description && (
              <p id={descriptionId} className={styles.description}>
                {description}
              </p>
            )}
          </div>
          {headerActions && <div className={styles.headerActions}>{headerActions}</div>}
          {onExpand && (
            <button
              type="button"
              className={styles.close}
              onClick={onExpand}
              aria-label={messages.drawerExpand}
              data-focus-trap-skip-initial="true"
            >
              <svg className={styles.closeIcon} viewBox="0 0 14 14" aria-hidden="true">
                <polyline points="8.5 2.5 11.5 2.5 11.5 5.5" />
                <line x1="11.5" y1="2.5" x2="7.5" y2="6.5" />
                <polyline points="5.5 11.5 2.5 11.5 2.5 8.5" />
                <line x1="2.5" y1="11.5" x2="6.5" y2="7.5" />
              </svg>
            </button>
          )}
          <button
            type="button"
            className={styles.close}
            onClick={closeNow}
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
    </>
  );

  const slideHidden = getSlideVariants(side, dir === "rtl");

  return (
    <>
      {/* Hidden anchor for direction detection (always in DOM) */}
      <div ref={anchorRef} style={{ display: "none" }} />
      {discardQuestion}
      {useStatic ? (
        open ? (
          <>
            {!isDocked && (
              <div role="presentation" className={styles.overlay} onClick={dismissDrawer} />
            )}
            <div
              ref={attachPanelRef}
              id={resizeKey ? panelId : undefined}
              className={panelClasses}
              style={panelStyle}
              data-rialto-drawer={`${side}-${size}`}
              data-mode={isDocked ? "docked" : "modal"}
              {...panelRoleProps}
            >
              {panelBody}
            </div>
          </>
        ) : null
      ) : (
        <AnimatePresence>
          {open && (
            <>
              {/* Backdrop */}
              {!isDocked && (
                <motion.div
                  className={styles.overlay}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, transition: motionPreset.precisionExit }}
                  transition={motionPreset.spring}
                  onClick={dismissDrawer}
                />
              )}

              {/* Panel */}
              <motion.div
                ref={attachPanelRef}
                id={resizeKey ? panelId : undefined}
                className={panelClasses}
                style={panelStyle}
                // Read by Toast.module.css, which moves toasts beside an open end-side drawer.
                data-rialto-drawer={`${side}-${size}`}
                data-mode={isDocked ? "docked" : "modal"}
                {...panelRoleProps}
                initial={shouldReduceMotion ? {} : slideHidden}
                animate={shouldReduceMotion ? {} : slideOpen[side]}
                exit={
                  shouldReduceMotion
                    ? { transition: motionPreset.precisionExit }
                    : { ...slideHidden, transition: motionPreset.precisionExit }
                }
                transition={motionPreset.spring}
              >
                {panelBody}
              </motion.div>
            </>
          )}
        </AnimatePresence>
      )}
    </>
  );
});

Drawer.displayName = "Drawer";
