import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import styles from "./PaperTear.module.css";

/**
 * A sheet torn in two along a ragged edge, for a missing page or a broken
 * link. Both halves stay on the page and stay readable.
 *
 * @example
 * <PaperTear lower="This page is not here.">404</PaperTear>
 */
export interface PaperTearProps extends HTMLAttributes<HTMLDivElement> {
  /** The half above the tear. */
  children: ReactNode;
  /** The half below the tear. */
  lower: ReactNode;
  /** Whether the two halves have come apart. @default true */
  torn?: boolean;
}

export const PaperTear = forwardRef<HTMLDivElement, PaperTearProps>(
  ({ children, lower, torn = true, className, ...rest }, ref) => {
    const { reduced } = useMotionPreset();

    return (
      <div
        ref={ref}
        data-torn={torn}
        data-reduced-motion={reduced}
        className={cn(styles.paperTear, reduced && styles.reduced, className)}
        {...rest}
      >
        <div className={styles.upper}>{children}</div>
        <div className={styles.lower}>{lower}</div>
      </div>
    );
  }
);

PaperTear.displayName = "PaperTear";
