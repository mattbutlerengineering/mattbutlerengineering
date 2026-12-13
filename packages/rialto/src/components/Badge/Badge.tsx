import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { cn, variantClass } from "../../utils/class-composer";
import styles from "./Badge.module.css";

/**
 * A small status indicator label for counts, states, or categories.
 * Use the `dot` prop to prepend a colored status circle before the text.
 *
 * @example
 * <Badge variant="success" dot>
 *   Connected
 * </Badge>
 */
// `color` is omitted so `<Badge color="red">` fails typecheck: the legacy HTML
// attribute is inert here, and status colour comes from `variant` (#10349).
export interface BadgeProps extends Omit<HTMLAttributes<HTMLSpanElement>, "color"> {
  variant?: "neutral" | "accent" | "success" | "warning" | "error";
  /** Compact or default size */
  size?: "sm" | "md";
  /** Show a status dot before the label */
  dot?: boolean;
  /** Announce the label to screen readers when it changes (a status badge). Off by default so badges in table rows and counts stay silent. */
  announce?: boolean;
  children: ReactNode;
}

export const Badge = forwardRef<HTMLSpanElement, BadgeProps>(
  ({ variant = "neutral", size = "md", dot, announce, className, children, ...props }, ref) => {
    const classes = cn(styles.badge, styles[variant], variantClass(styles, size, "md"), className);

    return (
      <span
        ref={ref}
        className={classes}
        aria-live={announce ? "polite" : undefined}
        aria-atomic={announce ? true : undefined}
        {...props}
      >
        {dot && <span className={styles.dot} />}
        {children}
      </span>
    );
  }
);

Badge.displayName = "Badge";
