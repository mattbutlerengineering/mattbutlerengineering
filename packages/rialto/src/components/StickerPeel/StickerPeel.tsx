import { forwardRef, type HTMLAttributes, type ReactNode } from "react";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import styles from "./StickerPeel.module.css";

/**
 * Presses its child onto the page like a sticker: it lands lifted with a curled
 * corner, then settles flat. Plays once per mount and adds no semantics.
 *
 * @example
 * <StickerPeel><BookingSticker /></StickerPeel>
 */
export interface StickerPeelProps extends HTMLAttributes<HTMLSpanElement> {
  /** The sticker. */
  children: ReactNode;
  /** Whether to play the peel-on when it mounts. @default true */
  play?: boolean;
}

export const StickerPeel = forwardRef<HTMLSpanElement, StickerPeelProps>(
  ({ children, play = true, className, ...rest }, ref) => {
    const { reduced } = useMotionPreset();

    return (
      <span
        ref={ref}
        data-play={play}
        data-reduced-motion={reduced}
        className={cn(styles.stickerPeel, reduced && styles.reduced, className)}
        {...rest}
      >
        {children}
      </span>
    );
  }
);

StickerPeel.displayName = "StickerPeel";
