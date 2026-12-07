import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import styles from "./PaperEnvelope.module.css";

/**
 * An envelope whose flap swings open and whose letter slides up out of it.
 * For invitations and other rare reveals.
 *
 * While closed the letter is `inert`; only the `front` is readable.
 *
 * @example
 * <PaperEnvelope front="For your party">Join us on Friday.</PaperEnvelope>
 */
export interface PaperEnvelopeProps extends HTMLAttributes<HTMLDivElement> {
  /** The letter inside. */
  children: ReactNode;
  /** Printed on the front pocket of the envelope. */
  front?: ReactNode;
  /** Whether the envelope is open with the letter out. @default true */
  open?: boolean;
}

export const PaperEnvelope = forwardRef<HTMLDivElement, PaperEnvelopeProps>(
  ({ children, front, open = true, className, ...rest }, ref) => {
    const { reduced } = useMotionPreset();
    const concealed = open ? {} : ({ inert: true, "aria-hidden": true } as const);

    return (
      <div
        ref={ref}
        data-open={open}
        data-reduced-motion={reduced}
        className={cn(styles.paperEnvelope, reduced && styles.reduced, className)}
        {...rest}
      >
        <div className={styles.letter} {...concealed}>
          {children}
        </div>
        <div className={styles.pocket}>
          <div className={styles.flap} aria-hidden="true" />
          <div className={styles.front}>{front}</div>
        </div>
      </div>
    );
  }
);

PaperEnvelope.displayName = "PaperEnvelope";
