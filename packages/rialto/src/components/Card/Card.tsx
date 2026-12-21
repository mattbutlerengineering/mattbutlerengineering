import { forwardRef, useCallback, type HTMLAttributes, type ReactNode } from "react";
import { motion, type HTMLMotionProps } from "framer-motion";
import { Heading, type HeadingLevel } from "../Heading/Heading";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { useTilt } from "../../hooks/useTilt";
import { cn } from "../../utils/class-composer";
import styles from "./Card.module.css";

/** The neutral identity slots (`data-identity` scopes in the identity tokens), or `none` to reset. */
type CardIdentity =
  | `${"place" | "seating" | "hours" | "rules" | "guest" | "queue" | "offering"}-${1 | 2 | 3}`
  | "none";

/**
 * A content container with elevated, glass, or flat surface treatments.
 * Use Card to group related content into a visually distinct panel.
 *
 * @example
 * <Card variant="elevated" title="Session Data">
 *   <p>Lap times and telemetry info</p>
 * </Card>
 *
 * @example
 * <Card tilt title="Interactive Card">
 *   <p>Hover to see 3D tilt effect</p>
 * </Card>
 */
export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** Surface treatment: `"elevated"` (shadow), `"glass"` (opaque, border and shine), or `"flat"` (no shadow) */
  variant?: "elevated" | "glass" | "flat";
  /** Enable subtle cursor-tracking 3D tilt on hover. Disabled for `glass` variant. */
  tilt?: boolean;
  title?: string;
  /** Semantic heading level for the title, routed through the Heading primitive. @default 3 */
  headingLevel?: HeadingLevel;
  subtitle?: string;
  children?: ReactNode;
  /**
   * The identity slot this card wears: sets `data-identity`, so the card's inline-start edge (and
   * any chip inside) takes that slot's paint. Without it the card inherits the nearest
   * `[data-identity]` scope above it; `"none"` draws no edge. Works on every variant, including `glass`;
   * under forced colors the edge is drawn in `CanvasText`.
   */
  identity?: CardIdentity;
}

const TiltCard = forwardRef<
  HTMLDivElement,
  {
    classes: string;
    identity?: CardIdentity;
    body: ReactNode;
    rest: HTMLAttributes<HTMLDivElement>;
  }
>(({ classes, identity, body, rest }, forwardedRef) => {
  const { ref: tiltRef, style, onMouseMove, onMouseLeave } = useTilt(true);

  const mergedRef = useCallback(
    (el: HTMLDivElement | null) => {
      tiltRef(el);
      if (typeof forwardedRef === "function") {
        forwardedRef(el);
      } else if (forwardedRef) {
        forwardedRef.current = el;
      }
    },
    [forwardedRef, tiltRef]
  );

  return (
    <motion.div
      ref={mergedRef}
      className={classes}
      style={style}
      onMouseMove={onMouseMove}
      onMouseLeave={onMouseLeave}
      data-tilt={true}
      data-identity={identity}
      {...(rest as HTMLMotionProps<"div">)}
    >
      {body}
    </motion.div>
  );
});

TiltCard.displayName = "TiltCard";

export const Card = forwardRef<HTMLDivElement, CardProps>(
  (
    {
      variant = "elevated",
      tilt = false,
      title,
      headingLevel = 3,
      subtitle,
      identity,
      className,
      children,
      ...props
    },
    forwardedRef
  ) => {
    const tiltEnabled = tilt && variant !== "glass";
    const { reduced: shouldReduceMotion } = useMotionPreset();

    const variantStyle =
      variant === "glass" ? styles.glass : variant === "flat" ? styles.flat : styles.card;

    const classes = cn(variantStyle, className);

    const body = (
      <>
        {(title || subtitle) && (
          <div className={styles.header}>
            {title && (
              <Heading level={headingLevel} size={6} className={styles.title}>
                {title}
              </Heading>
            )}
            {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
          </div>
        )}
        {children}
      </>
    );

    if (tiltEnabled && !shouldReduceMotion) {
      return (
        <TiltCard
          ref={forwardedRef}
          classes={classes}
          identity={identity}
          body={body}
          rest={props}
        />
      );
    }

    return (
      <div
        ref={forwardedRef}
        className={classes}
        data-tilt={tiltEnabled || undefined}
        data-identity={identity}
        {...props}
      >
        {body}
      </div>
    );
  }
);

Card.displayName = "Card";
