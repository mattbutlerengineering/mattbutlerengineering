import {
  forwardRef,
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { motion } from "framer-motion";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { IconSwap } from "../../motion/IconSwap";
import { Button, type ButtonProps } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { Tooltip } from "../Tooltip/Tooltip";
import { VisuallyHidden } from "../VisuallyHidden/VisuallyHidden";
import { cn } from "../../utils/class-composer";
import styles from "./CopyButton.module.css";

type CopyButtonStatus = "idle" | "copied" | "error";

const DEFAULT_RESET_DELAY = 2000;

const GLYPH_SIZE: Record<NonNullable<ButtonProps["size"]>, number> = {
  sm: 14,
  md: 16,
  lg: 18,
};

/**
 * Copies text to the clipboard with animated confirmation feedback, tooltip
 * status updates, and a polite live-region announcement.
 *
 * Composes {@link IconButton} when no visible label is passed (defaulting to
 * `variant="ghost"` and `tooltip={true}`), or {@link Button} when `children`
 * provides a visible label. Uses {@link IconSwap} and `useMotionPreset()` for
 * blur-free cross-scale feedback and instant reduced-motion fallback.
 *
 * Not for: duplicating or cloning a domain record (use `Button` or
 * `DropdownMenu`), or triggering a share sheet.
 *
 * @example
 * <CopyButton value="RES-4821" label="Copy confirmation code" />
 * @keyboard Enter / Space - Copies the value to the clipboard
 */
export interface CopyButtonProps extends Omit<
  ButtonProps,
  "children" | "isLoading" | "loadingText" | "announce" | "value" | "onCopy" | "onError"
> {
  /** Text to copy to the clipboard, or a sync/async getter called on click. */
  value: string | (() => string | Promise<string>);
  /** Optional accessible label describing what is copied. Defaults to localized `copy`. */
  label?: string;
  /** Optional feedback label shown/announced after copying. Defaults to localized `copied`. */
  copiedLabel?: string;
  /** Optional feedback label shown/announced if copying fails. Defaults to localized `copyFailed`. */
  errorLabel?: string;
  /** Optional visible text label; renders a labeled `Button` instead of `IconButton`. */
  children?: ReactNode;
  /** Milliseconds before resetting back to idle. Defaults to `2000`. */
  resetDelay?: number;
  /**
   * Hover/focus tooltip reflecting the current state (`Copy` → `Copied`).
   * Defaults to `true` in icon-only mode and `false` when `children` is provided.
   */
  tooltip?: ReactNode | boolean;
  /** Called with the copied string after writing to the clipboard succeeds. */
  onCopy?: (value: string) => void;
  /** Called if resolving `value` or writing to the clipboard fails. */
  onError?: (error: unknown) => void;
}

function CopyGlyph({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={styles.svg}
    >
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5" />
    </svg>
  );
}

function CheckGlyph({ size, reduced }: { size: number; reduced: boolean }) {
  const motionPreset = useMotionPreset();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={styles.svg}
    >
      {reduced ? (
        <path d="M3.5 8.5L6.5 11.5L12.5 4.5" />
      ) : (
        <motion.path
          d="M3.5 8.5L6.5 11.5L12.5 4.5"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={motionPreset.precision}
        />
      )}
    </svg>
  );
}

function ErrorGlyph({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={styles.svg}
    >
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 5v3.5" />
      <path d="M8 11h.01" />
    </svg>
  );
}

export const CopyButton = forwardRef<HTMLButtonElement, CopyButtonProps>(function CopyButton(
  {
    value,
    label,
    copiedLabel,
    errorLabel,
    children,
    resetDelay = DEFAULT_RESET_DELAY,
    tooltip,
    variant = "ghost",
    size = "md",
    type = "button",
    disabled,
    className,
    onClick,
    onCopy,
    onError,
    "aria-label": ariaLabelProp,
    ...props
  },
  ref
) {
  const { messages } = useRialtoLocale();
  const motionPreset = useMotionPreset();
  const [status, setStatus] = useState<CopyButtonStatus>("idle");
  const [announcement, setAnnouncement] = useState("");
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);

  const hasVisibleLabel = children !== undefined && children !== null && children !== false;
  const idleLabel = label ?? messages.copy;
  const resolvedCopiedLabel = copiedLabel ?? messages.copied;
  const resolvedErrorLabel = errorLabel ?? messages.copyFailed;
  const glyphSize = GLYPH_SIZE[size];
  const resolvedTooltip = tooltip ?? !hasVisibleLabel;

  const clearResetTimer = useCallback(() => {
    if (resetTimerRef.current !== undefined) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = undefined;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearResetTimer();
    };
  }, [clearResetTimer]);

  const scheduleReset = useCallback(() => {
    clearResetTimer();
    resetTimerRef.current = setTimeout(() => {
      resetTimerRef.current = undefined;
      if (mountedRef.current) {
        setStatus("idle");
        setAnnouncement("");
      }
    }, resetDelay);
  }, [clearResetTimer, resetDelay]);

  const handleClick = useCallback(
    async (event: MouseEvent<HTMLButtonElement>) => {
      onClick?.(event);
      if (event.defaultPrevented || disabled) return;

      const requestId = ++requestIdRef.current;
      clearResetTimer();

      try {
        const resolvedValue = typeof value === "function" ? await value() : value;
        const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
        if (!clipboard || typeof clipboard.writeText !== "function") {
          throw new Error("Clipboard API unavailable");
        }
        await clipboard.writeText(resolvedValue);

        if (!mountedRef.current || requestId !== requestIdRef.current) return;
        setStatus("copied");
        setAnnouncement(resolvedCopiedLabel);
        onCopy?.(resolvedValue);
        scheduleReset();
      } catch (error) {
        if (!mountedRef.current || requestId !== requestIdRef.current) return;
        setStatus("error");
        setAnnouncement(resolvedErrorLabel);
        onError?.(error);
        scheduleReset();
      }
    },
    [
      clearResetTimer,
      disabled,
      onClick,
      onCopy,
      onError,
      resolvedCopiedLabel,
      resolvedErrorLabel,
      scheduleReset,
      value,
    ]
  );

  const glyph =
    status === "copied" ? (
      <CheckGlyph size={glyphSize} reduced={motionPreset.reduced} />
    ) : status === "error" ? (
      <ErrorGlyph size={glyphSize} />
    ) : (
      <CopyGlyph size={glyphSize} />
    );

  const swappedIcon = (
    <IconSwap stateKey={status} className={styles.icon}>
      {glyph}
    </IconSwap>
  );

  const stateClass = status === "copied" ? styles.copied : status === "error" ? styles.error : null;
  const classes = cn(styles.copyButton, stateClass, className);

  const tooltipContent =
    resolvedTooltip === false
      ? undefined
      : status === "copied"
        ? resolvedCopiedLabel
        : status === "error"
          ? resolvedErrorLabel
          : resolvedTooltip === true
            ? idleLabel
            : resolvedTooltip;

  const visibleText =
    status === "copied" ? resolvedCopiedLabel : status === "error" ? resolvedErrorLabel : children;

  const control = hasVisibleLabel ? (
    <Button
      ref={ref}
      variant={variant}
      size={size}
      type={type}
      disabled={disabled}
      className={classes}
      data-status={status}
      aria-label={ariaLabelProp ?? label}
      onClick={handleClick}
      {...props}
    >
      {swappedIcon}
      <span className={styles.label}>{visibleText}</span>
    </Button>
  ) : (
    <IconButton
      ref={ref}
      variant={variant}
      size={size}
      type={type}
      disabled={disabled}
      className={classes}
      data-status={status}
      icon={swappedIcon}
      aria-label={ariaLabelProp ?? idleLabel}
      tooltip={tooltipContent}
      onClick={handleClick}
      {...props}
    />
  );

  const wrappedControl =
    hasVisibleLabel && tooltipContent !== undefined ? (
      <Tooltip content={tooltipContent}>{control}</Tooltip>
    ) : (
      control
    );

  return (
    <>
      {wrappedControl}
      <VisuallyHidden role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </VisuallyHidden>
    </>
  );
});

CopyButton.displayName = "CopyButton";
