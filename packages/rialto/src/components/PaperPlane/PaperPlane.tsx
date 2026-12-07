import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import styles from "./PaperPlane.module.css";

/**
 * A folded paper plane that swoops up and away once, for the moment something
 * is sent. It comes to rest above the message.
 *
 * @example
 * <PaperPlane>Your reply is on its way.</PaperPlane>
 */
export interface PaperPlaneProps extends HTMLAttributes<HTMLDivElement> {
  /** The message under the plane. */
  children?: ReactNode;
}

export const PaperPlane = forwardRef<HTMLDivElement, PaperPlaneProps>(
  ({ children, className, ...rest }, ref) => {
    const { reduced } = useMotionPreset();

    return (
      <div
        ref={ref}
        data-reduced-motion={reduced}
        className={cn(styles.paperPlane, reduced && styles.reduced, className)}
        {...rest}
      >
        <svg className={styles.plane} viewBox="0 0 48 32" aria-hidden="true" focusable="false">
          <path className={styles.wing} d="M2 12 46 2 20 19Z" />
          <path className={styles.fold} d="M20 19 46 2 30 30Z" />
          <path className={styles.keel} d="M20 19 22 28 26 24Z" />
        </svg>
        {children ? <div className={styles.message}>{children}</div> : null}
      </div>
    );
  }
);

PaperPlane.displayName = "PaperPlane";
