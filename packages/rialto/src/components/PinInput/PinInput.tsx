import {
  forwardRef,
  useRef,
  useState,
  useCallback,
  type KeyboardEvent,
  type ClipboardEvent,
  type ChangeEvent,
} from "react";
import { motion } from "framer-motion";
import { Lock } from "lucide-react";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn, variantClass } from "../../utils/class-composer";
import { DisabledTooltip } from "../DisabledTooltip/DisabledTooltip";
import { useField } from "../../hooks/useField";
import styles from "./PinInput.module.css";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";

/* ── Types ───────────────────────────────────── */

/**
 * Fixed-length code entry field (PIN, OTP, verification codes).
 * Renders one input cell per character with automatic focus advance, paste support,
 * and a spring pop animation when a character is entered.
 *
 * @example
 * <PinInput label="Verification code" length={6} value={code} onChange={setCode} />
 * <PinInput mask type="numeric" onComplete={handleSubmit} />
 * <PinInput length={4} type="alphanumeric" error hint="Code expired" />
 * @keyboard ArrowLeft / ArrowRight - Moves between cells
 * @keyboard Backspace - Clears the cell, or the one before when already empty
 */
export interface PinInputProps {
  /** Number of input cells (default 4) */
  length?: number;
  /** Obscure entered characters like a password field */
  mask?: boolean;
  /** Accepted character set — `"numeric"` restricts to digits only */
  type?: "numeric" | "alphanumeric";
  size?: "sm" | "md" | "lg";
  label?: string;
  hint?: string;
  error?: boolean;
  /** When true, the field is required; renders the required marker */
  required?: boolean;
  /** When true and not required, shows "(optional)" after the label */
  showOptional?: boolean;
  disabled?: boolean;
  /** Explains why the pin input is disabled. Shown in a tooltip; requires `disabled` to be true. */
  disabledReason?: string;
  value?: string;
  onChange?: (value: string) => void;
  /** Fires when all cells are filled */
  onComplete?: (value: string) => void;
  className?: string;
}

/* ── Component ──────────────────────────────── */
export const PinInput = forwardRef<HTMLDivElement, PinInputProps>(function PinInput(
  {
    length = 4,
    mask = false,
    type = "numeric",
    size = "md",
    label,
    hint,
    error = false,
    required,
    showOptional,
    disabled = false,
    disabledReason,
    value: valueProp,
    onChange,
    onComplete,
    className = "",
  },
  ref
) {
  const { messages } = useRialtoLocale();
  const field = useField({ error, required, hint, showOptional });
  const cellRefs = useRef<(HTMLInputElement | null)[]>([]);
  const { spring, reduced: shouldReduceMotion } = useMotionPreset();
  // Omitting `value` is uncontrolled, which is how the docs demos are written.
  // Defaulting it to "" made those demos controlled-and-stuck: focus advanced
  // and every cell stayed empty.
  const [uncontrolledValue, setUncontrolledValue] = useState("");
  const isControlled = valueProp !== undefined;
  const value = isControlled ? valueProp : uncontrolledValue;

  const safeLength = Number.isFinite(length) && length >= 1 ? Math.floor(length) : 1;
  // The string value cannot hold a gap, so remember which cell was emptied. Any
  // value the cells do not spell (the parent reset or replaced it) wins.
  const [cells, setCells] = useState<string[]>([]);
  const keepsCells = cells.length === safeLength && cells.join("") === value;
  const chars = keepsCells ? cells : Array.from({ length: safeLength }, (_, i) => value[i] ?? "");

  const focusCell = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(index, safeLength - 1));
      cellRefs.current[clamped]?.focus();
    },
    [safeLength]
  );

  const updateValue = useCallback(
    (newChars: string[]) => {
      const next = newChars.join("").slice(0, safeLength);
      setCells(newChars);
      if (!isControlled) setUncontrolledValue(next);
      onChange?.(next);
      if (next.length === safeLength) {
        onComplete?.(next);
      }
    },
    [isControlled, safeLength, onChange, onComplete]
  );

  const isValidChar = useCallback(
    (ch: string) => {
      if (type === "numeric") return /^[0-9]$/.test(ch);
      return /^[a-zA-Z0-9]$/.test(ch);
    },
    [type]
  );

  /* ── Handlers ────────────────────────────── */
  const handleChange = useCallback(
    (index: number) => (e: ChangeEvent<HTMLInputElement>) => {
      if (disabled) return;
      const raw = e.target.value;
      const valid = Array.from(raw).filter(isValidChar);
      if (valid.length === 0) return;

      const next = [...chars];
      if (valid.length === 1 || (chars[index] !== "" && raw.length === 2 && valid.length === 2)) {
        const ch =
          valid.length === 2 ? (valid[0] === chars[index] ? valid[1]! : valid[0]!) : valid[0]!;
        next[index] = ch;
        updateValue(next);
        if (index < safeLength - 1) {
          focusCell(index + 1);
        }
        return;
      }

      let cursor = index;
      for (const ch of valid) {
        if (cursor >= safeLength) break;
        next[cursor] = ch;
        cursor++;
      }
      updateValue(next);
      focusCell(Math.min(cursor, safeLength - 1));
    },
    [disabled, chars, safeLength, isValidChar, updateValue, focusCell]
  );

  const handleKeyDown = useCallback(
    (index: number) => (e: KeyboardEvent<HTMLInputElement>) => {
      if (disabled) return;
      if (e.key === "Backspace") {
        e.preventDefault();
        const next = [...chars];
        if (chars[index]) {
          next[index] = "";
          updateValue(next);
        } else if (index > 0) {
          next[index - 1] = "";
          updateValue(next);
          focusCell(index - 1);
        }
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        focusCell(index - 1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        focusCell(index + 1);
      } else if (
        e.key === chars[index] &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        e.currentTarget.selectionStart !== e.currentTarget.selectionEnd
      ) {
        // Typing over a selection with the same text fires no change event.
        e.preventDefault();
        focusCell(index + 1);
      }
    },
    [disabled, chars, updateValue, focusCell]
  );

  const handlePaste = useCallback(
    (index: number) => (e: ClipboardEvent<HTMLInputElement>) => {
      if (disabled) return;
      e.preventDefault();
      const pasted = e.clipboardData.getData("text/plain").trim();
      const next = [...chars];
      let cursor = index;

      for (const ch of pasted) {
        if (cursor >= safeLength) break;
        if (isValidChar(ch)) {
          next[cursor] = ch;
          cursor++;
        }
      }

      if (cursor === index) return;
      updateValue(next);
      focusCell(Math.min(cursor, safeLength - 1));
    },
    [disabled, chars, safeLength, isValidChar, updateValue, focusCell]
  );

  /* ── Class names ─────────────────────────── */
  const wrapperClasses = cn(
    styles.wrapper,
    variantClass(styles, size, "md"),
    error && styles.error,
    className
  );

  const entryAnimation = shouldReduceMotion
    ? {}
    : {
        initial: { scale: 0.9, opacity: 0 },
        animate: { scale: 1, opacity: 1 },
        transition: spring,
      };

  const complete = chars.length === safeLength && chars.every((ch) => ch !== "");
  // Completion is announced via the always-mounted polite status region.
  // The error message is handled separately by the errorProps (role="alert")
  // element below so the two are never rendered as duplicate DOM text.
  const completionAnnouncement = !error && complete ? messages.codeComplete : "";

  return (
    <DisabledTooltip disabled={disabled} disabledReason={disabledReason}>
      <div ref={ref} className={wrapperClasses} aria-disabled={disabled || undefined}>
        {label && (
          <label id={`${field.id}-label`} className={styles.label}>
            {label}
            {field.requiredMarker}
            {field.showOptional && <span className={styles.optional}> {messages.optional}</span>}
            {disabled && disabledReason && (
              <Lock size={12} aria-hidden className={styles.lockIcon} />
            )}
          </label>
        )}

        <div
          className={styles.cells}
          role="group"
          aria-labelledby={label ? `${field.id}-label` : undefined}
          aria-describedby={hint ? field.descriptionProps.id : undefined}
        >
          {chars.map((ch, i) => {
            const filled = ch !== "";
            return (
              <motion.input
                key={i}
                ref={(el) => {
                  cellRefs.current[i] = el;
                }}
                className={styles.cell}
                type={mask ? "password" : "text"}
                inputMode={type === "numeric" ? "numeric" : "text"}
                pattern={type === "numeric" ? "[0-9]" : undefined}
                // Omit maxLength={1} so mobile one-time-code autofill can insert the full code into a cell.
                value={ch}
                disabled={disabled}
                readOnly={disabled}
                autoComplete="one-time-code"
                aria-invalid={field.controlProps["aria-invalid"]}
                aria-required={required || undefined}
                aria-label={messages.digitOf(i + 1, safeLength)}
                onChange={handleChange(i)}
                onKeyDown={handleKeyDown(i)}
                onPaste={handlePaste(i)}
                onFocus={(e) => e.target.select()}
                {...(filled ? entryAnimation : {})}
              />
            );
          })}
        </div>

        {hint &&
          (error ? (
            <span key="error" {...field.errorProps} className={styles.hint}>
              {hint}
            </span>
          ) : (
            <span key="hint" id={field.descriptionProps.id} className={styles.hint}>
              {hint}
            </span>
          ))}
        <span {...field.liveRegionProps}>{completionAnnouncement}</span>
      </div>
    </DisabledTooltip>
  );
});

PinInput.displayName = "PinInput";
