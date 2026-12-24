import { forwardRef, type HTMLAttributes } from "react";
import { motion, type TargetAndTransition, type Transition } from "framer-motion";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { cn } from "../../utils/class-composer";
import styles from "./AgentMark.module.css";

/** Activity state reflected by AgentMark: idle, thinking, working, streaming, awaiting, or incognito. */
export type AgentMarkState =
  "idle" | "thinking" | "working" | "streaming" | "awaiting" | "incognito";

/**
 * Compact presence mark representing the agent's current state.
 * Calm and static when `idle` or `incognito`; uses subtle transform/opacity
 * motion resolved through `useMotionPreset()` while active.
 *
 * Not for: a generic status indicator dot (use StatusLED) or an "AI" disclosure
 * badge with detail popover (use AgentLabel).
 * @example
 * <AgentMark state="thinking" size="md" />
 */
export interface AgentMarkProps extends Omit<HTMLAttributes<HTMLSpanElement>, "children"> {
  /** Current agent activity state. */
  state?: AgentMarkState;
  /** Visual size preset. */
  size?: "sm" | "md" | "lg";
  /** Optional accessible label override. Defaults to the localized state label. */
  label?: string;
  /** Hide from assistive technology when adjacent text already names the state. */
  decorative?: boolean;
}

interface StateMotion {
  animate: TargetAndTransition;
  transition: Transition;
}

const STATIC_ANIMATE: TargetAndTransition = { opacity: 1, scale: 1, rotate: 0 };

function getStateMotion(
  state: AgentMarkState,
  reduced: boolean,
  fallback: Transition
): StateMotion {
  if (reduced || state === "idle" || state === "incognito") {
    return { animate: STATIC_ANIMATE, transition: fallback };
  }

  switch (state) {
    case "thinking":
      return {
        animate: { opacity: [0.76, 1, 0.76], scale: [1, 1.05, 1] },
        transition: { duration: 2.2, ease: "easeInOut", repeat: Infinity },
      };
    case "working":
      return {
        animate: { rotate: [0, 360], opacity: 1, scale: 1 },
        transition: { duration: 2.4, ease: "linear", repeat: Infinity },
      };
    case "streaming":
      return {
        animate: { opacity: [0.72, 1, 0.72], scale: [0.96, 1.06, 0.96] },
        transition: { duration: 1.4, ease: "easeInOut", repeat: Infinity },
      };
    case "awaiting":
      return {
        animate: { opacity: [0.85, 1, 0.85], scale: [1, 1.04, 1] },
        transition: { duration: 1.8, ease: "easeInOut", repeat: Infinity },
      };
  }
}

export const AgentMark = forwardRef<HTMLSpanElement, AgentMarkProps>(function AgentMark(
  { state = "idle", size = "md", label, decorative = false, className, style, ...rest },
  ref
) {
  const { messages } = useRialtoLocale();
  const motionPreset = useMotionPreset();
  const { animate, transition } = getStateMotion(
    state,
    motionPreset.reduced,
    motionPreset.precision
  );

  const accessibleLabel = decorative ? undefined : (label ?? messages.agentState[state]);

  return (
    <span
      ref={ref}
      className={cn(styles.mark, styles[size], styles[state], className)}
      style={style}
      data-state={state}
      data-size={size}
      role={decorative ? undefined : "img"}
      aria-label={accessibleLabel}
      aria-hidden={decorative || undefined}
      {...rest}
    >
      <motion.span
        className={styles.glyph}
        aria-hidden="true"
        initial={false}
        animate={animate}
        transition={transition}
      >
        {state === "incognito" ? (
          <svg className={styles.icon} viewBox="0 0 16 16" fill="none">
            <path
              d="M2.5 8c1.4-2.4 3.4-3.6 5.5-3.6 1.2 0 2.3.4 3.3 1.1M13.5 8c-1.4 2.4-3.4 3.6-5.5 3.6-1.2 0-2.3-.4-3.3-1.1"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
            <line
              x1="3"
              y1="13"
              x2="13"
              y2="3"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          </svg>
        ) : state === "awaiting" ? (
          <svg className={styles.icon} viewBox="0 0 16 16" fill="none">
            <path
              d="M8 1.75 9.75 6.25 14.25 8 9.75 9.75 8 14.25 6.25 9.75 1.75 8 6.25 6.25Z"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinejoin="round"
              fill="currentColor"
              fillOpacity="0.18"
            />
            <circle cx="8" cy="8" r="1.25" fill="currentColor" />
          </svg>
        ) : (
          <svg className={styles.icon} viewBox="0 0 16 16" fill="none">
            <path
              d="M8 1.75 9.75 6.25 14.25 8 9.75 9.75 8 14.25 6.25 9.75 1.75 8 6.25 6.25Z"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </motion.span>
    </span>
  );
});

AgentMark.displayName = "AgentMark";
