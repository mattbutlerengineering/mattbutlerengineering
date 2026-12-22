import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useMotionPreset } from "../providers/useMotionPreset";
import { cn } from "../utils/class-composer";
import styles from "./IconSwap.module.css";

export interface IconSwapProps extends HTMLAttributes<HTMLSpanElement> {
  /** Key identifying the currently displayed icon state (e.g. `"copy"` | `"copied"`). */
  stateKey: string;
  /** Icon node for the active state. */
  children: ReactNode;
}

/**
 * Clean-room blur-free icon state swap primitive (ADR-074).
 *
 * Uses `scale: 0.92 -> 1` and `opacity` (strictly honoring the `>= 0.9` scale
 * floor and zero-blur ban) with asymmetric `precision` enter / `precisionExit`
 * close timing. Instant under reduced motion.
 */
export const IconSwap = forwardRef<HTMLSpanElement, IconSwapProps>(function IconSwap(
  { stateKey, className, children, ...rest },
  ref
) {
  const motionPreset = useMotionPreset();
  const initial = motionPreset.reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92 };
  const exit = motionPreset.reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92 };

  return (
    <span
      ref={ref}
      className={cn(styles.root, className)}
      data-reduced-motion={motionPreset.reduced ? "true" : undefined}
      {...rest}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={stateKey}
          className={styles.icon}
          initial={initial}
          animate={{ opacity: 1, scale: 1, transition: motionPreset.precision }}
          exit={{ ...exit, transition: motionPreset.precisionExit }}
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
});

IconSwap.displayName = "IconSwap";
