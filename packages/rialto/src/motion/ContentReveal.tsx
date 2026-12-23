import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { useMotionPreset } from "../providers/useMotionPreset";
import { cn } from "../utils/class-composer";
import styles from "./ContentReveal.module.css";

export interface ContentRevealProps extends HTMLAttributes<HTMLDivElement> {
  /** Use subtle 4px rise alongside opacity fade. Defaults to opacity-only. */
  variant?: "fade" | "subtle";
  children: ReactNode;
}

/**
 * Zero-JS CSS `@starting-style` entry reveal (ADR-074).
 *
 * Uses Rialto duration/easing tokens so `reduced-motion.ts` and `vibes.ts`
 * retime or zero it automatically. Renders visible immediately under reduced
 * motion and in browsers without `@starting-style`.
 */
export const ContentReveal = forwardRef<HTMLDivElement, ContentRevealProps>(function ContentReveal(
  { variant = "fade", className, children, ...rest },
  ref
) {
  const { reduced } = useMotionPreset();
  return (
    <div
      ref={ref}
      className={cn(
        !reduced && styles.reveal,
        !reduced && variant === "subtle" && styles.subtle,
        className
      )}
      data-reduced-motion={reduced ? "true" : undefined}
      {...rest}
    >
      {children}
    </div>
  );
});

ContentReveal.displayName = "ContentReveal";
