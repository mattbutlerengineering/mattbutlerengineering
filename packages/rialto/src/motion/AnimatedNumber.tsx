import { forwardRef, useState, type HTMLAttributes } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useMotionPreset } from "../providers/useMotionPreset";
import { cn } from "../utils/class-composer";
import styles from "./AnimatedNumber.module.css";

export interface AnimatedNumberProps extends Omit<HTMLAttributes<HTMLSpanElement>, "children"> {
  /** Numeric value to display. */
  value: number;
  /** Optional formatter (e.g. `Intl.NumberFormat().format`). Defaults to `String(value)`. */
  format?: (value: number) => string;
}

/**
 * Clean-room blur-free numeric transition primitive (ADR-074).
 *
 * Uses `tabular-nums` and cross-fades only changed digits vertically (±4px)
 * via `useMotionPreset().precision`. Exposes a single accessible text node for
 * assistive tech so screen readers read the full number, not individual digits.
 */
export const AnimatedNumber = forwardRef<HTMLSpanElement, AnimatedNumberProps>(
  function AnimatedNumber({ value, format, className, ...rest }, ref) {
    const motionPreset = useMotionPreset();
    const safeValue = Number.isFinite(value) ? value : 0;
    const [tracker, setTracker] = useState({ value: safeValue, direction: 1 });
    if (tracker.value !== safeValue) {
      setTracker({ value: safeValue, direction: safeValue >= tracker.value ? 1 : -1 });
    }
    const direction = tracker.direction;

    const formatted = format ? format(safeValue) : String(safeValue);
    const chars = Array.from(formatted);
    const travel = motionPreset.reduced ? 0 : direction * 4;

    return (
      <span
        ref={ref}
        className={cn(styles.root, className)}
        data-reduced-motion={motionPreset.reduced ? "true" : undefined}
        {...rest}
      >
        <span className={styles.srOnly}>{formatted}</span>
        <span aria-hidden="true">
          {chars.map((char, index) => {
            const isDigit = /\d/.test(char);
            if (!isDigit || motionPreset.reduced) {
              return (
                <span key={`s-${index}`} className={styles.glyph}>
                  {char}
                </span>
              );
            }
            const rightAlignedKey = chars.length - index;
            return (
              <span key={`d-${rightAlignedKey}`} className={styles.slot}>
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.span
                    key={char}
                    className={styles.glyph}
                    initial={{ opacity: 0, y: travel }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -travel }}
                    transition={motionPreset.precision}
                  >
                    {char}
                  </motion.span>
                </AnimatePresence>
              </span>
            );
          })}
        </span>
      </span>
    );
  }
);

AnimatedNumber.displayName = "AnimatedNumber";
