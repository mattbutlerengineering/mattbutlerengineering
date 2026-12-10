import { forwardRef, type HTMLAttributes } from "react";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import styles from "./KitchenTimerLoader.module.css";

/**
 * An indeterminate loader drawn as a mechanical kitchen timer: the dial turns
 * as it counts down, the timer shakes at zero, then it winds back up. No
 * progress semantics and no sound. Under reduced motion it holds still.
 *
 * @example
 * <KitchenTimerLoader aria-label="Plating your order" />
 */
export interface KitchenTimerLoaderProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  "aria-label"
> {
  /** Accessible name — required because the component renders as role="img". */
  "aria-label": string;
  /** Timer size preset. @default "md" */
  size?: "sm" | "md" | "lg";
}

const SIZE_CLASS = { sm: styles.sizeSm, md: styles.sizeMd, lg: styles.sizeLg } as const;
const TICK_ANGLES = Array.from({ length: 12 }, (_, index) => index * 30);

export const KitchenTimerLoader = forwardRef<HTMLDivElement, KitchenTimerLoaderProps>(
  ({ size = "md", className, ...rest }, ref) => {
    const { reduced } = useMotionPreset();

    return (
      <div
        ref={ref}
        role="img"
        data-reduced-motion={reduced}
        className={cn(
          styles.kitchenTimerLoader,
          SIZE_CLASS[size],
          reduced && styles.reduced,
          className
        )}
        {...rest}
      >
        <svg className={styles.drawing} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
          <g className={styles.ringer}>
            <circle className={styles.body} cx="24" cy="26" r="20" />
            <g className={styles.dial}>
              <circle className={styles.face} cx="24" cy="26" r="15" />
              {TICK_ANGLES.map((angle) => (
                <line
                  key={angle}
                  className={cn(styles.tick, angle === 0 && styles.zero)}
                  x1="24"
                  y1="13"
                  x2="24"
                  y2="16"
                  transform={`rotate(${angle} 24 26)`}
                />
              ))}
              {/* Longer above the center than below, so the turn is readable. */}
              <line className={styles.knob} x1="24" y1="20" x2="24" y2="30" />
            </g>
            <path className={styles.pointer} d="M24 12 L19.5 2.5 H28.5 Z" />
          </g>
        </svg>
      </div>
    );
  }
);

KitchenTimerLoader.displayName = "KitchenTimerLoader";
