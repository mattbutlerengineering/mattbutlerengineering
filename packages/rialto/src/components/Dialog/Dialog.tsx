import {
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { useMotionPreset, useStaticReducedMotion } from "../../providers/useMotionPreset";
import { useReturnFocus } from "../../hooks/useReturnFocus";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import { useEscapeKey } from "../../hooks/useEscapeKey";
import { Heading } from "../Heading/Heading";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { cn } from "../../utils/class-composer";
import { DialogLayerContext } from "./DialogLayerContext";
import buttons from "../ConfirmDialog/ConfirmDialog.module.css";
import styles from "./Dialog.module.css";

/**
 * A modal dialog that renders centered over a backdrop overlay.
 * Traps focus inside the panel while open and closes on Escape or backdrop click.
 *
 * Not for: a yes or no question (use ConfirmDialog) or a long side task (use Drawer).
 * @example
 * <Dialog open={showDialog} onClose={() => setShowDialog(false)} title="Edit profile">
 *   <p>Dialog body content here.</p>
 * </Dialog>
 * @keyboard Escape - Closes the dialog, or asks first when `hasUnsavedChanges`
 * @keyboard Tab / Shift+Tab - Cycles within the dialog
 * @keyboard focus - Moves to the first control after the close button on open, returns to the trigger on close
 */
export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children?: ReactNode;
  /** Content rendered below the body in a fixed footer area */
  footer?: ReactNode;
  /**
   * ARIA role of the panel. Use `"alertdialog"` for an interruption that needs
   * an immediate response (e.g. a destructive confirmation). Default `"dialog"`.
   */
  role?: "dialog" | "alertdialog";
  className?: string;
  /**
   * Restore focus to the opener on close. Pass `false` only when the caller
   * places focus itself on every close path. Default `true`.
   */
  returnFocus?: boolean;
  /**
   * The form inside holds something the user would lose. Escape and the backdrop, which are easy to hit
   * by accident, then ask before they close; the close button and the caller's own buttons do not.
   */
  hasUnsavedChanges?: boolean;
}

/**
 * How Dialog and Drawer answer Escape and the backdrop while a form in them is dirty (ADR-100).
 * Returns what those two should call, and the question to render.
 */
export function useDiscardGuard(
  open: boolean,
  onClose: () => void,
  hasUnsavedChanges: boolean | undefined
): [dismiss: () => void, question: ReactNode] {
  const { messages } = useRialtoLocale();
  const [asking, setAsking] = useState(false);
  // A surface closed by other means must not ask when it opens again.
  if (asking && !(open && hasUnsavedChanges)) setAsking(false);
  if (hasUnsavedChanges === undefined) return [onClose, null];

  const keep = () => setAsking(false);
  return [
    hasUnsavedChanges ? () => setAsking(true) : onClose,
    <Dialog
      key="discard"
      open={asking}
      onClose={keep}
      role="alertdialog"
      title={messages.discardTitle}
      description={messages.discardDescription}
      footer={
        <>
          <button type="button" className={cn(buttons.button, buttons.cancel)} onClick={keep}>
            {messages.keepEditing}
          </button>
          <button
            type="button"
            className={cn(buttons.button, buttons.confirm, buttons.destructive)}
            onClick={() => {
              setAsking(false);
              onClose();
            }}
          >
            {messages.discardChanges}
          </button>
        </>
      }
    />,
  ];
}

export const Dialog = forwardRef<HTMLDivElement, DialogProps>(
  (
    {
      open,
      onClose,
      title,
      description,
      children,
      footer,
      role = "dialog",
      className,
      returnFocus = true,
      hasUnsavedChanges,
    },
    ref
  ) => {
    const parentLayer = useContext(DialogLayerContext);
    // Created up front so a nested dialog can portal into it on its first
    // render; the overlay's ref attaches it before any effect runs.
    const [layer] = useState(() =>
      typeof document === "undefined" ? null : document.createElement("div")
    );
    const attachLayer = useCallback(
      (overlay: HTMLDivElement | null) => {
        if (overlay && layer) overlay.appendChild(layer);
      },
      [layer]
    );
    const { messages } = useRialtoLocale();
    const motionPreset = useMotionPreset();
    const shouldReduceMotion = motionPreset.reduced;
    const useStatic = useStaticReducedMotion(shouldReduceMotion);
    const panelRef = useRef<HTMLDivElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);
    const titleId = useId();
    const descriptionId = useId();

    useReturnFocus(open && returnFocus);
    const [dismiss, discardQuestion] = useDiscardGuard(open, onClose, hasUnsavedChanges);
    useEscapeKey(dismiss, open);
    // A drag from inside the panel released on the backdrop clicks the backdrop: not a dismissal.
    const pressedInside = useRef(false);
    const overlayProps = {
      onPointerDown: (e: React.PointerEvent) => {
        pressedInside.current = e.target !== e.currentTarget;
      },
      onClick: (e: React.MouseEvent) => {
        if (e.target === e.currentTarget && !pressedInside.current) dismiss();
      },
    };
    useFocusTrap(panelRef, open);

    // A scroll container must be keyboard-reachable (WCAG 2.1.1) or its overflow
    // is unreadable without a mouse. Only an overflowing body earns the tab
    // stop, so short dialogs gain none. Imperative DOM, not state: rialto bans
    // setState in effects. The observer sees the body resize, which is what
    // flips it in or out of overflow once the panel caps its height.
    useEffect(() => {
      const body = bodyRef.current;
      if (!open || !body) return;
      const sync = () => {
        if (body.scrollHeight > body.clientHeight) {
          body.tabIndex = 0;
          body.setAttribute("role", "region");
          body.setAttribute("aria-label", messages.scrollableContent);
        } else {
          body.removeAttribute("tabindex");
          body.removeAttribute("role");
          body.removeAttribute("aria-label");
        }
      };
      sync();
      // The resize observer only sees the body's own box. Content that changes
      // scrollHeight without resizing it (an absolute child, text shrinking to
      // exactly the cap) needs the mutation observer.
      const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
      resize?.observe(body);
      const mutation = new MutationObserver(sync);
      mutation.observe(body, { childList: true, subtree: true, characterData: true });
      return () => {
        resize?.disconnect();
        mutation.disconnect();
      };
    }, [open, messages.scrollableContent]);

    const attachPanelRef = (node: HTMLDivElement | null) => {
      (panelRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    };

    const panelContent = (
      <>
        <div className={styles.header}>
          {title && (
            <Heading level={2} size={6} id={titleId} className={styles.title}>
              {title}
            </Heading>
          )}
          <button
            type="button"
            className={styles.close}
            onClick={onClose}
            aria-label={messages.closeDialog}
            data-focus-trap-skip-initial="true"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 14 14"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M1 1l12 12M13 1L1 13" />
            </svg>
          </button>
        </div>
        {/* The description lives in the scroller so a long one scrolls instead of
            pushing the footer off-screen; aria-describedby still resolves by id.
            The body is never the initial focus. */}
        <div ref={bodyRef} className={styles.body} data-focus-trap-skip-initial="true">
          {description && (
            <p id={descriptionId} className={styles.description}>
              {description}
            </p>
          )}
          <DialogLayerContext.Provider value={layer}>
            {children}
            {discardQuestion}
          </DialogLayerContext.Provider>
        </div>
        {footer && <div className={styles.footer}>{footer}</div>}
      </>
    );

    const dialog = useStatic ? (
      open ? (
        <div
          ref={attachLayer}
          role="presentation"
          className={styles.overlay}
          data-rialto-dialog-overlay=""
          {...overlayProps}
        >
          <div
            ref={attachPanelRef}
            className={cn(styles.panel, className)}
            role={role}
            aria-modal
            aria-labelledby={title ? titleId : undefined}
            aria-label={title ? undefined : messages.dialog}
            aria-describedby={description ? descriptionId : undefined}
          >
            {panelContent}
          </div>
        </div>
      ) : null
    ) : (
      <AnimatePresence>
        {open && (
          <motion.div
            ref={attachLayer}
            className={styles.overlay}
            // The showcase shell's content column is `isolation: isolate`, which
            // traps this overlay's z-index under the sticky nav. The shell lifts
            // that column while this attribute is present. Popovers also set
            // aria-modal, so the attribute — not the ARIA state — is the signal.
            data-rialto-dialog-overlay=""
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: motionPreset.precisionExit }}
            transition={motionPreset.precision}
            {...overlayProps}
          >
            <motion.div
              ref={attachPanelRef}
              className={cn(styles.panel, className)}
              role={role}
              aria-modal
              aria-labelledby={title ? titleId : undefined}
              aria-label={title ? undefined : messages.dialog}
              aria-describedby={description ? descriptionId : undefined}
              transition={motionPreset.springGentle}
              initial={shouldReduceMotion ? undefined : { opacity: 0, y: 12, scale: 0.97 }}
              animate={shouldReduceMotion ? undefined : { opacity: 1, y: 0, scale: 1 }}
              exit={
                shouldReduceMotion
                  ? undefined
                  : { opacity: 0, y: 8, scale: 0.98, transition: motionPreset.precisionExit }
              }
            >
              {panelContent}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    );

    // A top-level dialog renders in place, so it keeps its RialtoProvider's
    // scoped vibe variables and `dir`. A nested one is portaled beside the outer
    // panel (transformed by framer-motion), which would otherwise trap it and
    // paint it over its text; the layer is still inside the provider subtree.
    return parentLayer ? createPortal(dialog, parentLayer) : dialog;
  }
);

Dialog.displayName = "Dialog";
