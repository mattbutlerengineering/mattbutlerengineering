import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "../../utils/class-composer";
import { Heading, type HeadingLevel } from "../Heading/Heading";
import { EmptyIllustration } from "./empty-illustrations";
import type { EmptyIllustrationId } from "./empty-illustration-ids";
import styles from "./EmptyState.module.css";

/** Why the region is empty (ADR-109). */
type EmptyStateKind = "first-use" | "no-results" | "cleared" | "error" | "no-permission";

/**
 * Props for the EmptyState component, a centered placeholder shown when a list, table,
 * or content area has no items to display.
 *
 * A complete empty state names an `illustration`, a `heading`, and either an `action`
 * or a `description` (ADR-109).
 *
 * @example
 * <EmptyState
 *   illustration="reservations"
 *   heading="No reservations yet"
 *   description="New bookings for this day will appear here."
 *   action={<Button>Add reservation</Button>}
 * />
 */
export interface EmptyStateProps extends HTMLAttributes<HTMLDivElement> {
  /** Registered illustration for this page or feature. Decorative. */
  illustration?: EmptyIllustrationId;
  /** Custom icon — used when no illustration id is given */
  icon?: ReactNode;
  /** Heading text */
  heading?: string;
  /** Semantic heading level for the heading, routed through the Heading primitive. @default 2 */
  headingLevel?: HeadingLevel;
  /** Description text below the heading */
  description?: string;
  /** Action slot — typically a Button */
  action?: ReactNode;
  /** Optional help or guide link under the primary action */
  secondaryAction?: ReactNode;
  /** Empty-state variant from ADR-109 */
  kind?: EmptyStateKind;
  /** Surface variant */
  variant?: "flat" | "elevated";
  /** Size — affects illustration size, spacing, and typography */
  size?: "sm" | "md";
  /**
   * Announce the placeholder politely to screen readers. Opt in only where the
   * EmptyState replaces results after a user action (a filter that empties a list);
   * leave off for an empty list present at page load.
   */
  announce?: boolean;
}

/* ── Component ──────────────────────────────── */
export const EmptyState = forwardRef<HTMLDivElement, EmptyStateProps>(function EmptyState(
  {
    illustration,
    icon,
    heading,
    headingLevel = 2,
    description,
    action,
    secondaryAction,
    kind = "first-use",
    variant = "flat",
    size = "md",
    announce,
    className = "",
    ...rest
  },
  ref
) {
  const showIllustration = illustration !== undefined || icon !== null;
  const resolvedArt =
    illustration !== undefined ? (
      <EmptyIllustration id={illustration} />
    ) : icon === undefined ? (
      <EmptyIllustration id="rialto-demo" />
    ) : (
      icon
    );

  const classes = cn(
    styles.emptyState,
    variant === "elevated" && styles.elevated,
    size === "sm" && styles.sm,
    className
  );

  return (
    <div
      ref={ref}
      className={classes}
      data-empty-kind={kind}
      data-illustration={illustration}
      aria-live={announce ? "polite" : undefined}
      aria-atomic={announce ? true : undefined}
      {...rest}
    >
      {showIllustration && resolvedArt && (
        <div className={styles.icon} aria-hidden="true">
          {resolvedArt}
        </div>
      )}

      {heading && (
        <Heading level={headingLevel} size={6} className={styles.heading}>
          {heading}
        </Heading>
      )}

      {description && <p className={styles.description}>{description}</p>}

      {action && <div className={styles.action}>{action}</div>}

      {secondaryAction && <div className={styles.secondary}>{secondaryAction}</div>}
    </div>
  );
});

EmptyState.displayName = "EmptyState";
