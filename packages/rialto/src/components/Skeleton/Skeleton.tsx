import { createContext, forwardRef, useContext, useEffect, type CSSProperties } from "react";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { cn } from "../../utils/class-composer";
import styles from "./Skeleton.module.css";

/** Bundlers replace `process.env.NODE_ENV`; declared locally because rialto does not load Node types. */
declare const process: { env: { NODE_ENV?: string } } | undefined;

const SkeletonGroupContext = createContext(false);

/* ── Types ───────────────────────────────────── */
type SkeletonVariant = "text" | "heading" | "circle" | "rect" | "card";

/**
 * Props for the Skeleton component, a pulsing placeholder shape that communicates loading
 * state before real content appears.
 *
 * Use `lines` with `"text"` or `"heading"` variants to generate a multi-line paragraph skeleton
 * where the last line is automatically shortened for a natural look.
 *
 * @example
 * <Skeleton variant="circle" width={48} />
 * <Skeleton variant="text" lines={3} width="100%" />
 * <Skeleton variant="card" width={300} height={180} />
 */
export interface SkeletonProps {
  /** Shape variant controls border-radius and default height */
  variant?: SkeletonVariant;
  /** Explicit width (CSS value) */
  width?: string | number;
  /** Explicit height (CSS value) */
  height?: string | number;
  /** Number of skeleton lines to render (for text/heading) */
  lines?: number;
  /** Gap between lines */
  gap?: string | number;
  className?: string;
}

/* ── Component ──────────────────────────────── */
export const Skeleton = forwardRef<HTMLDivElement, SkeletonProps>(
  ({ variant = "rect", width, height, lines = 1, gap = 8, className = "" }, ref) => {
    const insideGroup = useContext(SkeletonGroupContext);

    useEffect(() => {
      if (!insideGroup && typeof process !== "undefined" && process.env.NODE_ENV !== "production") {
        console.warn(
          "Skeleton: a bare Skeleton is silent to screen readers. Wrap it in a SkeletonGroup so loading is announced."
        );
      }
    }, [insideGroup]);

    const style: CSSProperties = {
      width: typeof width === "number" ? `${width}px` : width,
      height: typeof height === "number" ? `${height}px` : height,
      ...(variant === "circle" && !height && width
        ? { height: typeof width === "number" ? `${width}px` : width }
        : {}),
    };

    const variantClass = styles[variant] ?? "";

    if (lines > 1 && (variant === "text" || variant === "heading")) {
      return (
        <div
          ref={ref}
          className={className}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: typeof gap === "number" ? `${gap}px` : gap,
          }}
          aria-hidden="true"
        >
          {Array.from({ length: lines }, (_, i) => (
            <div
              key={i}
              className={cn(styles.skeleton, variantClass)}
              style={{
                ...style,
                // Last line is shorter for a natural paragraph look
                width: i === lines - 1 ? "60%" : style.width,
              }}
            />
          ))}
        </div>
      );
    }

    return (
      <div
        ref={ref}
        className={cn(styles.skeleton, variantClass, className)}
        style={style}
        aria-hidden="true"
      />
    );
  }
);
Skeleton.displayName = "Skeleton";

/* ── Skeleton Group (compose a loading card) ── */
/**
 * Props for the SkeletonGroup component, a semantic wrapper that groups multiple
 * Skeleton elements into a single ARIA `role="status"` region with `aria-busy="true"`.
 *
 * Use this to compose complex loading placeholders (e.g. a card with avatar + text lines).
 *
 * @example
 * <SkeletonGroup>
 *   <Skeleton variant="circle" width={40} />
 *   <Skeleton variant="text" lines={2} width="80%" />
 * </SkeletonGroup>
 */
export interface SkeletonGroupProps {
  children: React.ReactNode;
  className?: string;
}

export const SkeletonGroup = forwardRef<HTMLDivElement, SkeletonGroupProps>(
  ({ children, className = "" }, ref) => {
    const { messages } = useRialtoLocale();
    return (
      <div
        ref={ref}
        className={className}
        role="status"
        aria-label={messages.loadingContent}
        aria-busy="true"
      >
        <SkeletonGroupContext.Provider value={true}>{children}</SkeletonGroupContext.Provider>
      </div>
    );
  }
);
SkeletonGroup.displayName = "SkeletonGroup";
