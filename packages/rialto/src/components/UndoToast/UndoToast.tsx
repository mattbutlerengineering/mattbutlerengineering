import { forwardRef, useCallback, useEffect, useRef, useState, type FocusEvent } from "react";
import { motion } from "framer-motion";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import styles from "./UndoToast.module.css";

/** How long a toast lingers once nothing more can be done with it. */
const DEFAULT_LINGER_MS = 6000;

type Phase = "plain" | "open" | "undoing" | "undone" | "expired";

/**
 * "Agent saved X" with an Undo button and a stated window ("Undo until 3:42 PM").
 * Rialto cannot undo anything: Undo shows only when the host gives `onUndo` and a
 * `undoableUntil` still in the future. Without both it is a plain notice with no
 * button and no promise of one.
 *
 * It speaks for itself: its title and its status line are status regions, so a save and each
 * change of state are announced. It shows the window as a clock time, which never ticks, so
 * nothing re-announces.
 * The window itself follows the clock and does not pause; only dismissal pauses, on
 * hover and while focus is inside.
 *
 * Not for: a notice the host raises from anywhere (use ToastProvider); that Toast has
 * no Undo window and cannot hold itself open while it is focused.
 * @example
 * <UndoToast what="Table 4" undoableUntil={iso} onUndo={() => undoAction(id)} onDismiss={hide} />
 * @keyboard Enter / Space - Undoes the save
 * @keyboard focus - While focus is inside, the toast is never dismissed
 */
export interface UndoToastProps {
  /** What was saved, in staff words ("Table 4"); shown as "Agent saved Table 4". */
  what: string;
  /** ISO time after which Undo no longer works. Read once, when the toast mounts. */
  undoableUntil?: string;
  /** Reverses the save. Reject to say it failed; Undo then stays on offer inside the window. */
  onUndo?: () => Promise<void>;
  /** Called once the toast has done its job and nobody is hovering or focused on it. */
  onDismiss?: () => void;
  /** Milliseconds a finished toast stays before `onDismiss`. Default 6000. */
  duration?: number;
  className?: string;
}

/**
 * The text for a live region, one render late. A region that already exists when its text
 * changes is announced; one inserted with its text is not reliably. So it mounts empty and
 * is filled after mount, and every later change is announced too.
 */
function useSpoken(text: string | null): string {
  const [spoken, setSpoken] = useState("");
  useEffect(() => {
    setSpoken(text ?? "");
  }, [text]);
  return spoken;
}

function startPhase(until: string | undefined, onUndo: UndoToastProps["onUndo"]): Phase {
  const at = until === undefined ? Number.NaN : Date.parse(until);
  return onUndo && at > Date.now() ? "open" : "plain";
}

export const UndoToast = forwardRef<HTMLDivElement, UndoToastProps>(function UndoToast(
  { what, undoableUntil, onUndo, onDismiss, duration = DEFAULT_LINGER_MS, className },
  ref
) {
  const { messages: t, locale } = useRialtoLocale();
  const { reduced } = useMotionPreset();
  const [phase, setPhase] = useState<Phase>(() => startPhase(undoableUntil, onUndo));
  const [failed, setFailed] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const deadline = undoableUntil === undefined ? Number.NaN : Date.parse(undoableUntil);
  // The bar runs from full at mount to empty at the deadline.
  const [windowMs] = useState(() => Math.max(0, deadline - Date.now()));
  const onDismissRef = useRef(onDismiss);
  const mountedRef = useRef(true);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // The window closes on the clock, whatever the pointer or focus is doing.
  useEffect(() => {
    if (phase !== "open") return;
    const id = setTimeout(
      () => setPhase((p) => (p === "open" ? "expired" : p)),
      Math.max(0, deadline - Date.now())
    );
    return () => clearTimeout(id);
  }, [phase, deadline]);

  // Dismissal waits while Undo is on offer, and pauses on hover and while focused.
  const holding = hovered || focused;
  useEffect(() => {
    if (holding || phase === "open" || phase === "undoing") return;
    const id = setTimeout(() => onDismissRef.current?.(), duration);
    return () => clearTimeout(id);
  }, [holding, phase, duration]);

  const undo = useCallback(async () => {
    if (phase !== "open" || !onUndo) return;
    setFailed(false);
    setPhase("undoing");
    try {
      await onUndo();
      if (mountedRef.current) setPhase("undone");
    } catch {
      // The host reports why; the toast only needs to say it did not work and let staff retry.
      if (!mountedRef.current) return;
      setFailed(true);
      setPhase(Date.now() < deadline ? "open" : "expired");
    }
  }, [phase, onUndo, deadline]);

  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
  };

  const hasUndo = phase !== "plain";
  let status: string | null = null;
  if (phase === "open") status = failed ? t.undoFailed : t.undoUntil(formatClock(deadline, locale));
  else if (phase === "undoing") status = t.undoing;
  else if (phase === "undone") status = t.undone;
  else if (phase === "expired") status = t.undoExpired;

  const spokenTitle = useSpoken(t.agentSaved(what));
  const spokenStatus = useSpoken(status);

  return (
    <div
      ref={ref}
      role="group"
      aria-label={t.agentSaved(what)}
      className={cn(styles.toast, className)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={handleBlur}
    >
      <p className={styles.title} role="status">
        {spokenTitle}
      </p>
      {hasUndo && (
        <div className={styles.row}>
          <p className={styles.status} role="status">
            {spokenStatus}
          </p>
          <button
            type="button"
            className={styles.undo}
            aria-disabled={phase !== "open" ? true : undefined}
            onClick={() => void undo()}
          >
            {t.undo}
          </button>
        </div>
      )}
      {(phase === "open" || phase === "undoing") && !reduced && (
        <motion.div
          className={styles.countdown}
          aria-hidden="true"
          initial={{ scaleX: 1 }}
          animate={{ scaleX: 0 }}
          transition={{ duration: windowMs / 1000, ease: "linear" }}
        />
      )}
    </div>
  );
});

UndoToast.displayName = "UndoToast";

function formatClock(at: number, locale: string | undefined): string {
  return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(
    new Date(at)
  );
}
