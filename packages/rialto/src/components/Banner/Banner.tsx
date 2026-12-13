import {
  forwardRef,
  useEffect,
  useState,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import { focusAfterRemoval } from "../../utils/focus-after-removal";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import styles from "./Banner.module.css";

/**
 * Props for the Banner component, a full-width page-level message displayed at the top
 * of a view to communicate system status, feature announcements, or critical warnings.
 *
 * Unlike Alert (inline), Banner spans the full content width and is intended for one-per-page messaging.
 *
 * Not for: a message about one section or form (use Alert).
 * @example
 * <Banner variant="warning" dismissible action={<Button size="sm">Update</Button>}>
 *   A new version is available. Please update to continue.
 * </Banner>
 * @keyboard Enter / Space - Dismisses, on the dismiss button of a dismissible banner
 * @keyboard focus - After dismissing, moves to the next focusable control, else the previous one
 * @invalid `onDismiss` without `dismissible`: there is no dismiss button, so it never runs.
 */
export interface BannerProps extends HTMLAttributes<HTMLDivElement> {
  /** Visual and semantic variant */
  variant?: "info" | "warning" | "error" | "accent" | "success";
  /** Allow the user to dismiss */
  dismissible?: boolean;
  /** Callback when dismissed */
  onDismiss?: () => void;
  /** Optional action slot (e.g. a Button) */
  action?: ReactNode;
  children: ReactNode;
}

const variantIcons: Record<string, ReactNode> = {
  info: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6.5" />
      <path d="M8 7v4" />
      <circle cx="8" cy="5.5" r="0.5" fill="currentColor" stroke="none" />
    </svg>
  ),
  warning: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 2L1.5 13h13L8 2z" />
      <path d="M8 6.5v3" />
      <circle cx="8" cy="11" r="0.5" fill="currentColor" stroke="none" />
    </svg>
  ),
  error: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6.5" />
      <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" />
    </svg>
  ),
  accent: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 1.5l2 4.5 5 .5-3.5 3.5 1 5L8 12.5 3.5 15l1-5L1 6.5l5-.5 2-4.5z" />
    </svg>
  ),
  success: (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6.5" />
      <path d="M5.5 8.5l1.75 1.75L10.5 6" />
    </svg>
  ),
};

/** Bundlers replace `process.env.NODE_ENV`; declared locally because rialto does not load Node types. */
declare const process: { env: { NODE_ENV?: string } } | undefined;

/* "One per page" is guidance, not something a single component instance can
   see on its own — count how many are mounted at once and warn in dev when
   more than one is, instead of silently rendering every one requested. */
const mountState = { count: 0 };

export const Banner = forwardRef<HTMLDivElement, BannerProps>(
  (
    { variant = "info", dismissible = false, onDismiss, action, children, className, ...props },
    ref
  ) => {
    const { messages } = useRialtoLocale();
    const [visible, setVisible] = useState(true);
    const { precision, reduced: shouldReduceMotion } = useMotionPreset();

    useEffect(() => {
      mountState.count += 1;
      if (
        mountState.count > 1 &&
        typeof process !== "undefined" &&
        process.env.NODE_ENV !== "production"
      ) {
        console.warn("Banner is meant to be one-per-page, but more than one is mounted at once.");
      }
      return () => {
        mountState.count -= 1;
      };
    }, []);

    const handleDismiss = (event: MouseEvent<HTMLButtonElement>) => {
      const root = event.currentTarget.closest<HTMLElement>('[role="alert"], [role="status"]');
      if (root) focusAfterRemoval(root);
      setVisible(false);
      onDismiss?.();
    };

    const role = variant === "error" || variant === "warning" ? "alert" : "status";

    return (
      <AnimatePresence>
        {visible && (
          <motion.div
            ref={ref}
            className={cn(styles.banner, styles[variant], className)}
            role={role}
            initial={shouldReduceMotion ? undefined : { opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={shouldReduceMotion ? undefined : { opacity: 0, y: -8 }}
            transition={precision}
            {...(props as React.ComponentProps<typeof motion.div>)}
          >
            <span className={styles.icon}>{variantIcons[variant]}</span>
            <span className={styles.body}>{children}</span>
            {action && <span className={styles.action}>{action}</span>}
            {dismissible && (
              <button
                type="button"
                className={styles.close}
                onClick={handleDismiss}
                aria-label={messages.dismiss}
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M1 1l10 10M11 1L1 11" />
                </svg>
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    );
  }
);

Banner.displayName = "Banner";
