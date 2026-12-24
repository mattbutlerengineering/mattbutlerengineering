import { forwardRef, useId, type HTMLAttributes } from "react";
import { motion } from "framer-motion";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import styles from "./Progress.module.css";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";

/* ── Progress Bar ────────────────────────────── */
/**
 * Props for the Progress bar component, used to visualize task completion or loading state.
 *
 * Omit `value` to render an indeterminate (looping) animation; provide a number 0-100 for determinate progress.
 *
 * @example
 * <Progress value={65} label="Uploading" showValue size="md" />
 * <Progress label="Processing..." />
 */
export interface ProgressProps extends HTMLAttributes<HTMLDivElement> {
  /** 0–100. Omit for indeterminate. */
  value?: number;
  label?: string;
  /** Show percentage value */
  showValue?: boolean;
  size?: "sm" | "md" | "lg";
  /** Announce determinate percentage changes via a polite live region. Off by default so rapidly ticking or decorative bars stay silent. */
  announce?: boolean;
}

export const Progress = forwardRef<HTMLDivElement, ProgressProps>(
  (
    {
      value,
      label,
      showValue,
      size = "md",
      announce,
      className,
      "aria-label": ariaLabel,
      ...props
    },
    ref
  ) => {
    const motionPreset = useMotionPreset();
    const shouldReduceMotion = motionPreset.reduced;
    const determinate = typeof value === "number" && Number.isFinite(value);
    const clamped = determinate ? Math.min(100, Math.max(0, value)) : 0;
    const accessibleName = ariaLabel ?? label;
    const announcement = determinate
      ? accessibleName
        ? `${accessibleName}: ${Math.round(clamped)}%`
        : `${Math.round(clamped)}%`
      : "";

    const trackClass = cn(
      styles.track,
      size === "sm" ? styles.trackSm : size === "lg" ? styles.trackLg : false
    );

    return (
      <div ref={ref} className={cn(styles.wrapper, className)} {...props}>
        {(label || showValue) && (
          <div className={styles.labelRow}>
            {label && <span className={styles.label}>{label}</span>}
            {showValue && determinate && (
              <span className={styles.value}>{Math.round(clamped)}%</span>
            )}
          </div>
        )}
        <div
          className={trackClass}
          role="progressbar"
          aria-valuenow={determinate ? clamped : undefined}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={accessibleName}
        >
          {determinate ? (
            <motion.div
              className={styles.fill}
              initial={shouldReduceMotion ? { scaleX: clamped / 100 } : { scaleX: 0 }}
              animate={{ scaleX: clamped / 100 }}
              transition={motionPreset.precision}
            />
          ) : (
            <div className={styles.indeterminate} />
          )}
        </div>
        {announce && (
          <span role="status" aria-live="polite" aria-atomic="true" className={styles.srOnly}>
            {announcement}
          </span>
        )}
      </div>
    );
  }
);

Progress.displayName = "Progress";

/* ── Light Trace Spinner ──────────────────────── */
/*   A single gold point of light tracing along    */
/*   a machined aluminum ring — like sunlight      */
/*   catching the beveled edge of brushed metal.   */
/**
 * Props for the Spinner component, a circular loading indicator styled as a gold light
 * tracing along a machined aluminum ring.
 *
 * Uses a CSS-only animation so it works even when JavaScript is blocked or React is hydrating.
 *
 * @example
 * <Spinner size="md" label="Loading results" />
 * <Spinner size="sm" />
 */
export interface SpinnerProps extends HTMLAttributes<HTMLDivElement> {
  size?: "sm" | "md" | "lg";
  label?: string;
}

export const Spinner = forwardRef<HTMLDivElement, SpinnerProps>(
  ({ size = "md", label: labelProp, className, ...props }, ref) => {
    const { messages } = useRialtoLocale();
    const gradientId = useId();
    const label = labelProp ?? messages.loading;
    const sizeClass =
      size === "sm" ? styles.traceSm : size === "lg" ? styles.traceLg : styles.traceMd;

    return (
      <div
        ref={ref}
        className={cn(styles.spinner, className)}
        role="status"
        aria-live="polite"
        aria-label={label}
        {...props}
      >
        <div className={cn(styles.trace, sizeClass)} aria-hidden="true">
          <svg className={styles.traceSvg} viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="var(--rialto-accent)" stopOpacity="0" />
                <stop offset="50%" stopColor="var(--rialto-accent-hover)" stopOpacity="1" />
                <stop offset="100%" stopColor="var(--rialto-accent)" stopOpacity="0.3" />
              </linearGradient>
            </defs>
            {/* Aluminum ring — the machined channel */}
            <circle className={styles.traceRing} cx="50" cy="50" r="46" />
            {/* Glow — soft gold halo behind the light point */}
            <circle className={styles.traceGlow} cx="50" cy="50" r="46" pathLength="100" />
            {/* Light point — the sharp gold trace */}
            <circle
              className={styles.tracePath}
              cx="50"
              cy="50"
              r="46"
              pathLength="100"
              stroke={`url(#${gradientId})`}
            />
          </svg>
        </div>
        {labelProp ? <span className={styles.spinnerLabel}>{labelProp}</span> : null}
      </div>
    );
  }
);

Spinner.displayName = "Spinner";
