import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import styles from "./PaperFold.module.css";

/**
 * A tri-fold sheet of paper — a menu card, an invitation, a booking keepsake.
 * The two side flaps swing open in 3D around their creases, the end flap first.
 * It unfolds once when it first appears and again whenever `open` flips back to
 * true. For rare reveal moments, not for something a person opens all day.
 *
 * While folded only the `cover` is readable; the three panels are `inert`.
 *
 * @example
 * <PaperFold cover="Dinner" start={<Starters />} end={<Desserts />}>
 *   <Mains />
 * </PaperFold>
 */
export interface PaperFoldProps extends HTMLAttributes<HTMLDivElement> {
  /** Content of the flap on the inline-start side. */
  start: ReactNode;
  /** Content of the center panel. */
  children: ReactNode;
  /** Content of the flap on the inline-end side. */
  end: ReactNode;
  /** Printed on the outside of the top flap, readable while folded. */
  cover?: ReactNode;
  /** Whether the sheet is unfolded. @default true */
  open?: boolean;
  /** Panel width preset. @default "md" */
  size?: "sm" | "md" | "lg";
}

const SIZE_CLASS = { sm: styles.sizeSm, md: styles.sizeMd, lg: styles.sizeLg } as const;

/** Removes a face from the tab order and the accessibility tree while it is turned away. */
const concealed = (hidden: boolean) =>
  hidden ? ({ inert: true, "aria-hidden": true } as const) : {};

export const PaperFold = forwardRef<HTMLDivElement, PaperFoldProps>(
  ({ start, children, end, cover, open = true, size = "md", className, ...rest }, ref) => {
    const { reduced } = useMotionPreset();

    return (
      <div
        ref={ref}
        data-open={open}
        data-reduced-motion={reduced}
        className={cn(styles.paperFold, SIZE_CLASS[size], reduced && styles.reduced, className)}
        {...rest}
      >
        <div className={cn(styles.flap, styles.start)} data-panel="start">
          <div className={styles.face} {...concealed(!open)}>
            {start}
          </div>
          <div className={styles.back} aria-hidden="true" />
        </div>
        <div className={styles.center} data-panel="center">
          <div className={styles.face} {...concealed(!open)}>
            {children}
          </div>
        </div>
        <div className={cn(styles.flap, styles.end)} data-panel="end">
          <div className={styles.face} {...concealed(!open)}>
            {end}
          </div>
          <div className={styles.back} {...concealed(open)}>
            {cover}
          </div>
        </div>
      </div>
    );
  }
);

PaperFold.displayName = "PaperFold";
