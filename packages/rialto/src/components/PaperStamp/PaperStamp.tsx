import { forwardRef, type CSSProperties, type HTMLAttributes, type ReactNode } from "react";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import styles from "./PaperStamp.module.css";

/**
 * An ink rubber stamp that presses onto the page once, with uneven ink.
 * For a rare verdict such as a confirmed booking, not for everyday status.
 *
 * @example
 * <PaperStamp tone="success">Confirmed</PaperStamp>
 */
export interface PaperStampProps extends HTMLAttributes<HTMLSpanElement> {
  /** The stamped label. */
  children: ReactNode;
  /** Ink color. @default "success" */
  tone?: "success" | "accent" | "danger";
  /** Resting rotation in degrees. @default -8 */
  tilt?: number;
}

const TONE_CLASS = {
  success: styles.success,
  accent: styles.accent,
  danger: styles.danger,
} as const;

export const PaperStamp = forwardRef<HTMLSpanElement, PaperStampProps>(
  ({ children, tone = "success", tilt = -8, className, style, ...rest }, ref) => {
    const { reduced } = useMotionPreset();

    return (
      <span
        ref={ref}
        data-reduced-motion={reduced}
        className={cn(styles.paperStamp, TONE_CLASS[tone], reduced && styles.reduced, className)}
        style={{ ...style, "--paperstamp-tilt": `${tilt}deg` } as CSSProperties}
        {...rest}
      >
        {children}
      </span>
    );
  }
);

PaperStamp.displayName = "PaperStamp";
