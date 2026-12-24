import { useState, type FocusEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { resolveToastDuration, type ToastData, type ToastVariant } from "./ToastContext";
import styles from "./Toast.module.css";

function ToastIcon({ variant }: { variant: ToastVariant }) {
  if (variant === "success") {
    return (
      <svg
        className={styles.icon}
        viewBox="0 0 18 18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <circle cx="9" cy="9" r="7" />
        <path d="M6 9l2 2 4-4" />
      </svg>
    );
  }
  if (variant === "error") {
    return (
      <svg
        className={styles.icon}
        viewBox="0 0 18 18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        aria-hidden="true"
        focusable="false"
      >
        <circle cx="9" cy="9" r="7" />
        <path d="M6 6l6 6M12 6l-6 6" />
      </svg>
    );
  }
  if (variant === "accent") {
    return (
      <svg
        className={styles.icon}
        viewBox="0 0 18 18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <circle cx="9" cy="9" r="7" />
        <path d="M9 5v3M9 11v1" />
      </svg>
    );
  }
  return null;
}

function ToastItem({
  toast: t,
  onDismiss,
  onPause,
  onResume,
}: {
  toast: ToastData;
  onDismiss: (id: string) => void;
  onPause?: (id: string, reason: "hover" | "focus") => void;
  onResume?: (id: string, reason: "hover" | "focus") => void;
}) {
  const { messages } = useRialtoLocale();
  const motionPreset = useMotionPreset();
  const shouldReduceMotion = motionPreset.reduced;
  const duration = resolveToastDuration(t.variant, t.duration);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;

  return (
    <motion.div
      data-toast-id={t.id}
      data-paused={paused ? "true" : undefined}
      className={cn(styles.toast, styles[t.variant ?? "default"])}
      initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.96 }}
      transition={motionPreset.precision}
      onMouseEnter={() => {
        setHovered(true);
        onPause?.(t.id, "hover");
      }}
      onMouseLeave={() => {
        setHovered(false);
        onResume?.(t.id, "hover");
      }}
      onFocus={() => {
        setFocused(true);
        onPause?.(t.id, "focus");
      }}
      onBlur={(event: FocusEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setFocused(false);
          onResume?.(t.id, "focus");
        }
      }}
    >
      <ToastIcon variant={t.variant ?? "default"} />
      {t.title && <p className={styles.title}>{t.title}</p>}
      {t.description && <p className={styles.description}>{t.description}</p>}
      {t.action && (
        <button
          type="button"
          className={styles.action}
          onClick={() => {
            t.action?.onClick();
            onDismiss(t.id);
          }}
        >
          {t.action.label}
        </button>
      )}

      <button
        type="button"
        className={styles.close}
        onClick={() => onDismiss(t.id)}
        aria-label={messages.dismissNotification}
        data-toast-dismiss=""
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M1 1l8 8M9 1l-8 8" />
        </svg>
      </button>

      {duration > 0 && (
        <div
          className={styles.countdown}
          style={{ animationDuration: `${duration}ms` }}
          aria-hidden="true"
        />
      )}
    </motion.div>
  );
}

export interface ToastAnimatedProps {
  toasts: ToastData[];
  onDismiss: (id: string) => void;
  onPause?: (id: string, reason: "hover" | "focus") => void;
  onResume?: (id: string, reason: "hover" | "focus") => void;
}

export function ToastAnimated({ toasts, onDismiss, onPause, onResume }: ToastAnimatedProps) {
  // Stay in normal flow. popLayout takes each toast out of flow, and a burst
  // of them then overlap with the last one left at a stuck offset.
  return (
    <AnimatePresence>
      {toasts.map((t) => (
        <ToastItem
          key={t.id}
          toast={t}
          onDismiss={onDismiss}
          onPause={onPause}
          onResume={onResume}
        />
      ))}
    </AnimatePresence>
  );
}
