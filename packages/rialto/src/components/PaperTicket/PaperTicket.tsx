import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import styles from "./PaperTicket.module.css";

/**
 * A paper ticket with a tear-off stub: a booking keepsake, a place in a queue.
 * When it first appears the stub tears along the perforation and settles a short
 * gap away. The stub never leaves the page and stays readable. For rare moments.
 *
 * @example
 * <PaperTicket stub="No. 42">Table for two, Friday at 7:30</PaperTicket>
 */
export interface PaperTicketProps extends HTMLAttributes<HTMLDivElement> {
  /** The main body of the ticket. */
  children: ReactNode;
  /** The tear-off part below the perforation. */
  stub: ReactNode;
  /** Whether the stub has torn away from the body. @default true */
  torn?: boolean;
}

export const PaperTicket = forwardRef<HTMLDivElement, PaperTicketProps>(
  ({ children, stub, torn = true, className, ...rest }, ref) => {
    const { reduced } = useMotionPreset();

    return (
      <div
        ref={ref}
        data-torn={torn}
        data-reduced-motion={reduced}
        className={cn(styles.paperTicket, reduced && styles.reduced, className)}
        {...rest}
      >
        <div className={styles.body}>{children}</div>
        <div className={styles.stub}>{stub}</div>
      </div>
    );
  }
);

PaperTicket.displayName = "PaperTicket";
