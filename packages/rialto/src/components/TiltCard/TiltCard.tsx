import {
  forwardRef,
  useCallback,
  useRef,
  useState,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from "react";
import { motion, useMotionValue, useSpring } from "framer-motion";
import { RotateCw } from "lucide-react";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import styles from "./TiltCard.module.css";

/**
 * Physical ISO/IEC 7810 ID-1 card primitive with cursor-tracked 3D spring tilt,
 * pointer-angle specular glare, multi-layer `preserve-3d` faces, and a smooth
 * 180° flip choreography. Used as the base for `PaymentCard` and `LoyaltyCard`.
 *
 * Not for general content panels — use `Card` for standard layout containers.
 *
 * @example
 * <TiltCard aria-label="Member card" front={<div>Front</div>} back={<div>Back</div>} />
 * @keyboard Enter / Space - Flips between the front and back faces when the flip button is focused
 */
export interface TiltCardProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** Content rendered on the front face of the card. */
  front: ReactNode;
  /** Optional content rendered on the back face; enables flipping when provided. */
  back?: ReactNode;
  /** Controlled flipped state (`true` shows the back face). */
  flipped?: boolean;
  /** Initial flipped state in uncontrolled mode. @default false */
  defaultFlipped?: boolean;
  /** Called whenever the card flips between front and back. */
  onFlipChange?: (flipped: boolean) => void;
  /** Enable cursor-tracking 3D spring tilt on fine-pointer hover. @default true */
  tilt?: boolean;
  /** Maximum tilt angle in degrees. @default 10 */
  maxTilt?: number;
  /** Render the accessible flip toggle button when `back` is provided. @default true */
  showFlipButton?: boolean;
  /** Custom accessible label for flipping to the back face. */
  flipToBackLabel?: string;
  /** Custom accessible label for flipping to the front face. */
  flipToFrontLabel?: string;
}

const concealedFaceProps = (hidden: boolean) =>
  hidden ? ({ inert: true, "aria-hidden": true } as const) : {};

export const TiltCard = forwardRef<HTMLDivElement, TiltCardProps>(
  (
    {
      front,
      back,
      flipped: controlledFlipped,
      defaultFlipped = false,
      onFlipChange,
      tilt = true,
      maxTilt = 10,
      showFlipButton = true,
      flipToBackLabel,
      flipToFrontLabel,
      className,
      onMouseMove,
      onMouseLeave,
      ...rest
    },
    forwardedRef
  ) => {
    const { messages } = useRialtoLocale();
    const motionPreset = useMotionPreset();
    const [uncontrolledFlipped, setUncontrolledFlipped] = useState(defaultFlipped);
    const sceneRef = useRef<HTMLDivElement | null>(null);

    const hasBack = back !== undefined && back !== null;
    const isFlipped = hasBack && (controlledFlipped ?? uncontrolledFlipped);
    const tiltEnabled = tilt && !motionPreset.reduced;

    const rotateX = useMotionValue(0);
    const rotateY = useMotionValue(0);
    const springX = useSpring(rotateX, motionPreset.tilt);
    const springY = useSpring(rotateY, motionPreset.tilt);

    const handleToggleFlip = useCallback(() => {
      if (!hasBack) return;
      const next = !isFlipped;
      if (controlledFlipped === undefined) {
        setUncontrolledFlipped(next);
      }
      onFlipChange?.(next);
    }, [hasBack, isFlipped, controlledFlipped, onFlipChange]);

    const handleMouseMove = useCallback(
      (event: MouseEvent<HTMLDivElement>) => {
        onMouseMove?.(event);
        const el = sceneRef.current;
        if (!tiltEnabled || !el) return;

        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;

        const px = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
        const py = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
        const nx = px * 2 - 1;
        const ny = py * 2 - 1;

        rotateX.set(-ny * maxTilt);
        rotateY.set(nx * maxTilt);

        const angle = (Math.atan2(ny, nx) * 180) / Math.PI + 90;
        el.style.setProperty("--tilt-glow-x", `${px * 100}%`);
        el.style.setProperty("--tilt-glow-y", `${py * 100}%`);
        el.style.setProperty("--tilt-angle", `${angle.toFixed(1)}deg`);
      },
      [onMouseMove, tiltEnabled, maxTilt, rotateX, rotateY]
    );

    const handleMouseLeave = useCallback(
      (event: MouseEvent<HTMLDivElement>) => {
        onMouseLeave?.(event);
        rotateX.set(0);
        rotateY.set(0);
        const el = sceneRef.current;
        if (el) {
          el.style.removeProperty("--tilt-glow-x");
          el.style.removeProperty("--tilt-glow-y");
          el.style.removeProperty("--tilt-angle");
        }
      },
      [onMouseLeave, rotateX, rotateY]
    );

    const buttonLabel = isFlipped
      ? (flipToFrontLabel ?? messages.tiltCard.flipToFront)
      : (flipToBackLabel ?? messages.tiltCard.flipToBack);

    const tiltStyle = tiltEnabled
      ? { rotateX: springX, rotateY: springY, transformPerspective: 1000 }
      : undefined;

    return (
      <div
        ref={forwardedRef}
        role="group"
        className={cn(styles.root, className)}
        data-reduced-motion={motionPreset.reduced ? "true" : undefined}
        {...rest}
      >
        <motion.div
          ref={sceneRef}
          className={styles.scene}
          style={tiltStyle}
          data-tilt={tiltEnabled ? "true" : undefined}
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
        >
          <motion.div
            className={styles.rotor}
            data-flipped={String(isFlipped)}
            initial={false}
            animate={{ rotateY: isFlipped ? 180 : 0 }}
            transition={motionPreset.springGentle}
          >
            <div className={cn(styles.face, styles.front)} {...concealedFaceProps(isFlipped)}>
              {front}
              <div className={styles.glare} aria-hidden="true" />
            </div>

            {hasBack && (
              <div className={cn(styles.face, styles.back)} {...concealedFaceProps(!isFlipped)}>
                {back}
                <div className={styles.glare} aria-hidden="true" />
              </div>
            )}
          </motion.div>
        </motion.div>

        {hasBack && showFlipButton && (
          <button
            type="button"
            className={styles.flipButton}
            aria-label={buttonLabel}
            aria-pressed={isFlipped}
            onClick={handleToggleFlip}
          >
            <RotateCw size={14} aria-hidden="true" />
          </button>
        )}
      </div>
    );
  }
);

TiltCard.displayName = "TiltCard";
