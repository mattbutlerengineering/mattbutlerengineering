import { forwardRef, type HTMLAttributes } from "react";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import styles from "./PaperLoader.module.css";

/**
 * An indeterminate loader: a square sheet folds in half, then in quarters, then
 * opens flat again. No progress semantics. Under reduced motion it holds still,
 * folded in half.
 *
 * @example
 * <PaperLoader aria-label="Finding tables" />
 */
export interface PaperLoaderProps extends Omit<HTMLAttributes<HTMLDivElement>, "aria-label"> {
  /** Accessible name — required because the component renders as role="img". */
  "aria-label": string;
  /** Sheet size preset. @default "md" */
  size?: "sm" | "md" | "lg";
}

const SIZE_CLASS = { sm: styles.sizeSm, md: styles.sizeMd, lg: styles.sizeLg } as const;
const COLUMNS = ["folding", "fixed"] as const;

export const PaperLoader = forwardRef<HTMLDivElement, PaperLoaderProps>(
  ({ size = "md", className, ...rest }, ref) => {
    const { reduced } = useMotionPreset();

    return (
      <div
        ref={ref}
        role="img"
        data-reduced-motion={reduced}
        className={cn(styles.paperLoader, SIZE_CLASS[size], reduced && styles.reduced, className)}
        {...rest}
      >
        {COLUMNS.map((column) => (
          <span key={column} className={cn(styles.column, styles[column])} aria-hidden="true">
            <span className={cn(styles.quarter, styles.top)} />
            <span className={styles.quarter} />
          </span>
        ))}
      </div>
    );
  }
);

PaperLoader.displayName = "PaperLoader";
