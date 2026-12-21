import { forwardRef, useState, type MouseEvent, type ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useMotionPreset, useStaticReducedMotion } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import { focusAfterRemoval } from "../../utils/focus-after-removal";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import styles from "./Alert.module.css";

/* ── Types ───────────────────────────────────── */
type AlertVariant = "info" | "success" | "warning" | "error";

/**
 * Props for the Alert component, an inline feedback message used to communicate
 * contextual information, success confirmations, warnings, or errors within a page flow.
 *
 * Dismissible alerts animate out and call `onDismiss` after the exit transition completes.
 *
 * Not for: a page-wide notice (use Banner) or a passing confirmation (use ToastProvider).
 * @example
 * <Alert variant="warning" title="Unsaved changes" dismissible>
 *   You have edits that haven't been saved yet.
 *   <Button size="sm">Save now</Button>
 * </Alert>
 * @keyboard Enter / Space - Dismisses, on the dismiss button of a dismissible alert
 * @keyboard focus - After dismissing, moves to the next focusable control, else the previous one
 * @invalid `onDismiss` without `dismissible`: there is no dismiss button, so it never runs.
 */
export interface AlertProps {
  variant?: AlertVariant;
  title?: string;
  children: ReactNode;
  /** Show dismiss button */
  dismissible?: boolean;
  /** Called when dismissed */
  onDismiss?: () => void;
  /** Action slot rendered below the description */
  actions?: ReactNode;
  className?: string;
}

/* ── Icons per variant ──────────────────────── */
const icons: Record<AlertVariant, ReactNode> = {
  info: (
    <svg
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="9" cy="9" r="7.5" />
      <path d="M9 8v4" />
      <circle cx="9" cy="5.75" r="0.25" fill="currentColor" stroke="none" />
    </svg>
  ),
  success: (
    <svg
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="9" cy="9" r="7.5" />
      <path d="M6 9.5l2 2 4-4.5" />
    </svg>
  ),
  warning: (
    <svg
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 2L1.5 15.5h15z" />
      <path d="M9 7v3.5" />
      <circle cx="9" cy="13" r="0.25" fill="currentColor" stroke="none" />
    </svg>
  ),
  error: (
    <svg
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="9" cy="9" r="7.5" />
      <path d="M6.5 6.5l5 5M11.5 6.5l-5 5" />
    </svg>
  ),
};

/* ── Component ──────────────────────────────── */
export const Alert = forwardRef<HTMLDivElement, AlertProps>(
  (
    { variant = "info", title, children, dismissible = false, onDismiss, actions, className = "" },
    ref
  ) => {
    const { messages } = useRialtoLocale();
    const [visible, setVisible] = useState(true);
    const { precision, reduced: shouldReduceMotion } = useMotionPreset();
    const useStatic = useStaticReducedMotion(shouldReduceMotion);
    // An error demands the reader's acknowledgement or a fix — letting it be
    // dismissed away loses that signal, so the variant wins over the prop.
    const canDismiss = dismissible && variant !== "error";

    function handleDismiss(event: MouseEvent<HTMLButtonElement>) {
      const root = event.currentTarget.closest<HTMLElement>('[role="alert"], [role="status"]');
      if (root) focusAfterRemoval(root);
      setVisible(false);
      onDismiss?.();
    }

    const role = variant === "error" || variant === "warning" ? "alert" : "status";
    const alertContent = (
      <>
        <div className={styles.icon}>{icons[variant]}</div>

        <div className={styles.body}>
          {title && <p className={styles.title}>{title}</p>}
          <div className={styles.description}>{children}</div>
          {actions && <div className={styles.actions}>{actions}</div>}
        </div>

        {canDismiss && (
          <button
            type="button"
            className={styles.close}
            onClick={handleDismiss}
            aria-label={messages.dismiss}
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
        )}
      </>
    );

    if (useStatic) {
      return visible ? (
        <div ref={ref} className={cn(styles.alert, styles[variant], className)} role={role}>
          {alertContent}
        </div>
      ) : null;
    }

    return (
      <AnimatePresence>
        {visible && (
          <motion.div
            ref={ref}
            className={cn(styles.alert, styles[variant], className)}
            role={role}
            initial={shouldReduceMotion ? undefined : { opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
            transition={precision}
          >
            {alertContent}
          </motion.div>
        )}
      </AnimatePresence>
    );
  }
);
Alert.displayName = "Alert";
