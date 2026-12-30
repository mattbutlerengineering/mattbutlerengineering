import { forwardRef, useEffect, useRef, useState, type CSSProperties } from "react";
import { motion } from "framer-motion";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { StatusLED } from "../StatusLED";
import { cn } from "../../utils/class-composer";
import styles from "./Avatar.module.css";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";

/* ── Avatar ──────────────────────────────────── */
/**
 * A circular user avatar that displays an image, falls back to engraved initials
 * derived from `name`, or shows a generic person icon. If the image fails to
 * load, the component automatically falls back to initials or icon.
 *
 * The avatar reads as a machined metal disc: warm aluminum-gradient face with a
 * hairline bezel, debossed initials, and a recessed LED status indicator that
 * breathes gently on "live" states (online / busy / away).
 *
 * @example Image with online LED
 * <Avatar src="/photos/user.jpg" name="Max Verstappen" size="lg" status="online" />
 *
 * @example Split-flap swap when the src changes (e.g., identity switch)
 * <Avatar src={userPhoto} name={user.name} transition="splitflap" />
 */
export interface AvatarProps {
  src?: string;
  alt?: string;
  name?: string;
  size?: "sm" | "md" | "lg" | "xl";
  status?: "online" | "offline" | "busy" | "away";
  /**
   * How the avatar reacts when `src` changes.
   * - `"fade"` (default) — swap instantly, matching the legacy behavior.
   * - `"splitflap"` — run the new image through a two-flap horizontal reveal
   *   that mirrors the library's SplitFlap aesthetic. Honors
   *   `prefers-reduced-motion` by snapping directly.
   */
  transition?: "fade" | "splitflap";
  /** Native tooltip text. Defaults to `name` when provided; pass `""` to suppress. */
  title?: string;
  className?: string;
  style?: CSSProperties;
}

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

interface FlapState {
  prevSrc: string;
  key: number;
}

const FLAP_DURATION_MS = 280;
const FLAP_CASCADE_MS = 80;

export const Avatar = forwardRef<HTMLDivElement, AvatarProps>(
  (
    {
      src,
      alt,
      name,
      size = "md",
      status,
      transition = "fade",
      title: titleProp,
      className,
      style,
    },
    ref
  ) => {
    // Record which src failed so a new URL can try again without a cleanup
    // effect. Comparing against the current `src` is pure derivation.
    const [failedSrc, setFailedSrc] = useState<string | null>(null);
    const { reduced: shouldReduceMotion } = useMotionPreset();

    // Track the last rendered src so we know what to "flip from" on change.
    const prevSrcRef = useRef<string | undefined>(src);
    const flapKeyRef = useRef(0);
    const [flapState, setFlapState] = useState<FlapState | null>(null);

    useEffect(() => {
      const prev = prevSrcRef.current;
      prevSrcRef.current = src;

      if (transition !== "splitflap") return;
      if (!prev || !src || prev === src) return;
      if (shouldReduceMotion) return;

      flapKeyRef.current += 1;
      setFlapState({ prevSrc: prev, key: flapKeyRef.current });
    }, [src, transition, shouldReduceMotion]);

    const showImage = Boolean(src) && failedSrc !== src;
    const initials = name ? getInitials(name) : undefined;
    const label = alt ?? name;
    const resolvedTitle = titleProp === undefined ? name : titleProp || undefined;

    return (
      <div
        ref={ref}
        className={cn(styles.avatar, styles[size], className)}
        title={resolvedTitle}
        style={style}
      >
        {showImage ? (
          <>
            <img
              className={styles.image}
              src={src}
              alt={label ?? ""}
              onError={() => setFailedSrc(src ?? null)}
            />
            {flapState && (
              <FlapStage
                key={flapState.key}
                prevSrc={flapState.prevSrc}
                onComplete={() => setFlapState(null)}
              />
            )}
          </>
        ) : initials ? (
          <span className={styles.initials} role={label ? "img" : undefined} aria-label={label}>
            {initials}
          </span>
        ) : (
          <svg
            width="60%"
            height="60%"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
            role={label ? "img" : undefined}
            aria-label={label}
            aria-hidden={label ? undefined : true}
            style={{ color: "var(--rialto-text-tertiary)" }}
          >
            <circle cx="8" cy="6" r="2.5" />
            <path d="M3 14c0-2.8 2.2-5 5-5s5 2.2 5 5" />
          </svg>
        )}
        {status && (
          <StatusLED
            variant={
              status === "offline"
                ? "off"
                : status === "busy"
                  ? "danger"
                  : status === "away"
                    ? "accent"
                    : "success"
            }
            size={size}
            pulse={status !== "offline"}
            label={status}
            className={styles.status}
          />
        )}
      </div>
    );
  }
);

Avatar.displayName = "Avatar";

/* ── Split-flap stage ────────────────────────── */
/**
 * Two horizontal flaps showing the previous image, rotating around the seam
 * while the new image waits underneath. `backface-visibility: hidden` drops
 * each flap out of sight past 90°, revealing the new image cleanly.
 */
interface FlapStageProps {
  prevSrc: string;
  onComplete: () => void;
}

function FlapStage({ prevSrc, onComplete }: FlapStageProps) {
  return (
    <div className={styles.flapStage} aria-hidden="true" data-testid="avatar-flap-stage">
      <motion.div
        className={cn(styles.flapHalf, styles.flapHalfTop)}
        initial={{ rotateX: 0 }}
        animate={{ rotateX: -180 }}
        transition={{ duration: FLAP_DURATION_MS / 1000, ease: "easeIn" }}
      >
        <img className={styles.flapImage} src={prevSrc} alt="" />
      </motion.div>
      <motion.div
        className={cn(styles.flapHalf, styles.flapHalfBottom)}
        initial={{ rotateX: 0 }}
        animate={{ rotateX: 180 }}
        transition={{
          duration: FLAP_DURATION_MS / 1000,
          delay: FLAP_CASCADE_MS / 1000,
          ease: "easeIn",
        }}
        onAnimationComplete={onComplete}
      >
        <img className={styles.flapImage} src={prevSrc} alt="" />
      </motion.div>
    </div>
  );
}

/* ── Avatar Group ────────────────────────────── */
/**
 * Displays a row of overlapping avatars with an overflow counter when the list exceeds `max`.
 * DOM order matches the visual left-to-right order; stacking uses z-index so the first avatar stays on top.
 *
 * @example
 * <AvatarGroup
 *   avatars={[
 *     { name: "Alice", src: "/a.jpg" },
 *     { name: "Bob", src: "/b.jpg" },
 *   ]}
 *   max={3}
 *   size="md"
 * />
 */
export interface AvatarGroupProps {
  avatars: AvatarProps[];
  /** Maximum visible avatars before showing a "+N" overflow counter */
  max?: number;
  size?: AvatarProps["size"];
  className?: string;
  /** Accessible name for the group. Defaults to the member names. */
  "aria-label"?: string;
}

function avatarGroupLabel(
  avatars: AvatarProps[],
  max: number,
  moreCount: (count: number) => string,
  fallback: string
): string {
  const names = avatars
    .map((avatar) => avatar.alt ?? avatar.name)
    .filter((name): name is string => Boolean(name));
  if (names.length === 0) return fallback;
  const visibleNames = names.slice(0, max);
  const overflow = avatars.length - max;
  return overflow > 0
    ? `${visibleNames.join(", ")}, ${moreCount(overflow)}`
    : visibleNames.join(", ");
}

export const AvatarGroup = forwardRef<HTMLDivElement, AvatarGroupProps>(
  ({ avatars, max = 4, size = "md", className, "aria-label": ariaLabel }, ref) => {
    const { messages } = useRialtoLocale();
    const visible = avatars.slice(0, max);
    const overflow = avatars.length - max;
    const label =
      ariaLabel ?? avatarGroupLabel(avatars, max, messages.moreCount, messages.avatarGroup);

    return (
      <div ref={ref} role="group" aria-label={label} className={cn(styles.group, className)}>
        {visible.map((avatar, i) => (
          <Avatar
            key={i}
            {...avatar}
            size={size}
            style={{ ["--avatar-stack" as string]: visible.length - i }}
          />
        ))}
        {overflow > 0 && (
          <div
            className={cn(styles.overflow, styles[size])}
            role="img"
            aria-label={messages.moreCount(overflow)}
            style={{ ["--avatar-stack" as string]: 0 }}
          >
            <span className={styles.overflowText} aria-hidden="true">
              +{overflow}
            </span>
          </div>
        )}
      </div>
    );
  }
);

AvatarGroup.displayName = "AvatarGroup";
