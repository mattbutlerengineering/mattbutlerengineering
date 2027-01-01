import { useRef, useEffect, useLayoutEffect, forwardRef } from "react";
import { Loader2 } from "lucide-react";
import { Dialog } from "../Dialog/Dialog";
import { cn } from "../../utils/class-composer";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import styles from "./ConfirmDialog.module.css";

function ConfirmIcon({ variant }: { variant: "default" | "destructive" }) {
  if (variant === "destructive") {
    return (
      <svg
        width="48"
        height="48"
        viewBox="0 0 48 48"
        fill="none"
        stroke="var(--rialto-error)"
        strokeWidth="1.5"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <circle cx="24" cy="24" r="20" />
        <path d="M24 14v12M24 32v2" />
      </svg>
    );
  }
  return (
    <svg
      width="48"
      height="48"
      viewBox="0 0 48 48"
      fill="none"
      stroke="var(--rialto-accent)"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="24" cy="24" r="20" />
      <path d="M16 24l6 6 12-12" />
    </svg>
  );
}

/**
 * A purpose-built confirmation dialog with confirm/cancel actions and an icon.
 * When `variant` is `"destructive"`, the cancel button receives initial focus
 * to prevent accidental confirmations, and the panel is `role="alertdialog"`.
 * The default variant is a plain `role="dialog"`.
 *
 * Not for: forms or more than two choices (use Dialog).
 * @example
 * <ConfirmDialog
 *   open={showConfirm}
 *   onConfirm={handleDelete}
 *   onCancel={() => setShowConfirm(false)}
 *   title="Delete item?"
 *   variant="destructive"
 * />
 * @keyboard Escape - Cancels
 * @keyboard Tab / Shift+Tab - Cycles within the dialog
 * @keyboard focus - Moves to confirm on open, or to cancel when destructive; returns to the trigger on close
 */
export interface ConfirmDialogProps {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  title: string;
  description?: string;
  /** Label for the confirm button */
  confirmLabel?: string;
  /** Label for the cancel button */
  cancelLabel?: string;
  /** "destructive" renders a red confirm button and focuses cancel by default */
  variant?: "default" | "destructive";
  /** Shows a loading cue on confirm and blocks both actions and dismissal — guards against a double-click while the confirmed action is in flight. */
  isPending?: boolean;
  className?: string;
}

// While a confirmed action is in flight Escape, the backdrop and the close button must not dismiss
// the dialog. The buttons use aria-disabled (not disabled) so the focused one keeps focus.
const ignore = () => {};

export const ConfirmDialog = forwardRef<HTMLDivElement, ConfirmDialogProps>(function ConfirmDialog(
  {
    open,
    onConfirm,
    onCancel,
    title,
    description,
    confirmLabel,
    cancelLabel,
    variant = "default",
    isPending = false,
    className,
  },
  ref
) {
  const { messages } = useRialtoLocale();
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  // While the dialog fades out its buttons keep the handlers they had when open, so a second tap
  // reads this instead: one question, one answer.
  const openRef = useRef(open);
  useLayoutEffect(() => {
    openRef.current = open;
  }, [open]);
  const answer = (act: () => void) => () => {
    if (openRef.current) act();
  };

  // Auto-focus: destructive → cancel, default → confirm
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      if (variant === "destructive") {
        cancelRef.current?.focus();
      } else {
        confirmRef.current?.focus();
      }
    }, 50);
    return () => clearTimeout(timer);
  }, [open, variant]);

  const confirmClass = cn(
    styles.button,
    styles.confirm,
    variant === "destructive" ? styles.destructive : styles.default
  );

  return (
    <Dialog
      ref={ref}
      className={className}
      open={open}
      onClose={isPending ? ignore : onCancel}
      role={variant === "destructive" ? "alertdialog" : "dialog"}
      title={title}
      description={description}
      footer={
        <>
          <button
            type="button"
            ref={cancelRef}
            className={cn(styles.button, styles.cancel)}
            onClick={isPending ? undefined : answer(onCancel)}
            aria-disabled={isPending || undefined}
          >
            {cancelLabel ?? messages.cancel}
          </button>
          <button
            type="button"
            ref={confirmRef}
            className={confirmClass}
            onClick={isPending ? undefined : answer(onConfirm)}
            aria-disabled={isPending || undefined}
            aria-busy={isPending || undefined}
          >
            {isPending && <Loader2 className={styles.spinner} size={14} aria-hidden />}
            {confirmLabel ?? messages.confirm}
          </button>
        </>
      }
    >
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          marginBottom: "var(--rialto-space-md)",
        }}
      >
        <ConfirmIcon variant={variant} />
      </div>
    </Dialog>
  );
});

ConfirmDialog.displayName = "ConfirmDialog";
