import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import styles from "./PaperReceipt.module.css";

/**
 * A receipt that feeds out of a printer slot and ends in a torn edge. For a
 * closing tally and other occasional summaries.
 *
 * @example
 * <PaperReceipt>84 covers, 31 table turns</PaperReceipt>
 */
export interface PaperReceiptProps extends HTMLAttributes<HTMLDivElement> {
  /** What is printed on the receipt. */
  children: ReactNode;
}

export const PaperReceipt = forwardRef<HTMLDivElement, PaperReceiptProps>(
  ({ children, className, ...rest }, ref) => {
    const { reduced } = useMotionPreset();

    return (
      <div
        ref={ref}
        data-reduced-motion={reduced}
        className={cn(styles.paperReceipt, reduced && styles.reduced, className)}
        {...rest}
      >
        <div className={styles.slot} aria-hidden="true" />
        <div className={styles.feed}>
          <div className={styles.sheet}>{children}</div>
        </div>
      </div>
    );
  }
);

PaperReceipt.displayName = "PaperReceipt";
