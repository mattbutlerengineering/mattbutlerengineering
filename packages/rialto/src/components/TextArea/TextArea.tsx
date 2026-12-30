import {
  forwardRef,
  useState,
  useRef,
  useCallback,
  useLayoutEffect,
  type TextareaHTMLAttributes,
} from "react";
import { Lock } from "lucide-react";
import { cn } from "../../utils/class-composer";
import { DisabledTooltip } from "../DisabledTooltip/DisabledTooltip";
import { useField } from "../../hooks/useField";
import styles from "./TextArea.module.css";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { countGraphemes as graphemeLength } from "../../utils/grapheme-length";

/* ── Types ───────────────────────────────────── */

/**
 * Multi-line text field with optional label, hint, error state, auto-resize, and character counter.
 * Accepts a subset of native `<textarea>` attributes for controlled or uncontrolled use.
 *
 * Requires an accessible name: pass `label` (renders a visible `<label>`) or,
 * for a visually-hidden name, `aria-label`/`aria-labelledby`. A lint rule
 * (`mbe-local/require-accessible-field-label`) enforces this at CI time.
 *
 * @example
 * <TextArea label="Bio" placeholder="Tell us about yourself" />
 * <TextArea label="Notes" autoResize maxLength={200} />
 * <TextArea label="Description" rows={5} error hint="Required" />
 * <TextArea aria-label="Bio" placeholder="Tell us about yourself" />
 * @keyboard Tab - Moves to and from the field; Enter adds a new line
 */
export interface TextAreaProps extends Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  "style" | "className"
> {
  label?: string;
  hint?: string;
  /** When true, applies error styling to the wrapper */
  error?: boolean;
  /** Auto-resize to fit content */
  autoResize?: boolean;
  /**
   * Soft maximum. Shows the counter and sets aria-invalid past the limit. Counted in UTF-16 code units unless countGraphemes is set. Not applied as the native maxlength attribute: that attribute would hard-stop input, and when counting graphemes it would also stop on a different boundary than the counter.
   */
  maxLength?: number;
  /**
   * Count maxLength in user-perceived characters (grapheme clusters). Off by default, so the counter matches String.length and Zod .max() on fields a server still limits in UTF-16 code units. Turn it on only where nothing else rejects the value by code units.
   * @default false
   */
  countGraphemes?: boolean;
  /** Explains why the textarea is disabled. Shown in a tooltip; requires `disabled` to be true. */
  disabledReason?: string;
  /** When true and not required, shows "(optional)" after the label */
  showOptional?: boolean;
  className?: string;
}

/* ── Component ──────────────────────────────── */
export const TextArea = forwardRef<HTMLDivElement, TextAreaProps>(
  (
    {
      label,
      hint,
      error = false,
      autoResize = false,
      maxLength,
      countGraphemes = false,
      disabledReason,
      showOptional: showOptionalProp,
      className = "",
      rows = 3,
      value,
      onChange,
      disabled,
      readOnly,
      required,
      id,
      ...rest
    },
    ref
  ) => {
    const { messages } = useRialtoLocale();
    const field = useField({ id, hint, error, required, showOptional: showOptionalProp });
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const autoResizeApplied = useRef(false);
    const [internalLength, setInternalLength] = useState(0);

    const handleAutoResize = useCallback(() => {
      const el = textareaRef.current;
      if (!el) return;
      if (!autoResize) {
        // Clear only the height auto-resize itself wrote. A drag on a
        // textarea without autoResize also sets style.height, and wiping
        // that on every keystroke would undo the user's resize.
        if (autoResizeApplied.current) {
          el.style.height = "";
          autoResizeApplied.current = false;
        }
        return;
      }
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
      autoResizeApplied.current = true;
    }, [autoResize]);

    // Fit existing content when auto-resize turns on, and follow controlled
    // value changes such as a parent clearing the field.
    useLayoutEffect(() => {
      handleAutoResize();
    }, [handleAutoResize, value, rows]);

    const handleChange = useCallback(
      (e: React.ChangeEvent<HTMLTextAreaElement>) => {
        onChange?.(e);
        setInternalLength(measureLength(e.target.value, countGraphemes));
        handleAutoResize();
      },
      [onChange, handleAutoResize, countGraphemes]
    );

    const currentLength =
      typeof value === "string" ? measureLength(value, countGraphemes) : internalLength;
    const isOver = maxLength != null && currentLength > maxLength;
    const counterId = `${field.id}-counter`;
    const describedBy =
      [field.controlProps["aria-describedby"], maxLength != null ? counterId : undefined]
        .filter(Boolean)
        .join(" ") || undefined;
    // The character counter is announced via the always-mounted polite status
    // region. The error message is handled separately by the errorProps
    // (role="alert") element below so the two are never rendered as
    // duplicate DOM text.
    const counterAnnouncement =
      !error && maxLength != null ? messages.characterCount(currentLength, maxLength, isOver) : "";

    return (
      <DisabledTooltip disabled={disabled} disabledReason={disabledReason}>
        <div ref={ref} className={cn(styles.wrapper, error && styles.error, className)}>
          {label && (
            <label {...field.labelProps} className={styles.label}>
              {label}
              {field.requiredMarker}
              {field.showOptional && <span className={styles.optional}> {messages.optional}</span>}
            </label>
          )}
          <div className={styles.textareaContainer}>
            <textarea
              ref={textareaRef}
              {...field.controlProps}
              aria-invalid={error || isOver ? true : undefined}
              className={cn(styles.textarea, autoResize && styles.autoResize)}
              rows={rows}
              value={value}
              onChange={handleChange}
              disabled={disabled}
              readOnly={readOnly}
              // `maxLength` is pulled out of `rest` on purpose. See the prop doc.
              {...rest}
              aria-describedby={
                [...new Set([rest["aria-describedby"], describedBy].filter(Boolean))]
                  .join(" ")
                  .trim() || undefined
              }
            />
            {disabled && disabledReason && (
              <Lock size={12} aria-hidden className={styles.lockIcon} />
            )}
          </div>
          {(hint || maxLength != null) && (
            <div className={styles.footer}>
              {hint &&
                (error ? (
                  <span key="error" {...field.errorProps} className={styles.hint}>
                    {hint}
                  </span>
                ) : (
                  <span key="hint" {...field.descriptionProps} className={styles.hint}>
                    {hint}
                  </span>
                ))}
              {maxLength != null && (
                <span id={counterId} className={cn(styles.counter, isOver && styles.counterOver)}>
                  {currentLength}/{maxLength}
                </span>
              )}
            </div>
          )}
          <span {...field.liveRegionProps}>{counterAnnouncement}</span>
        </div>
      </DisabledTooltip>
    );
  }
);
TextArea.displayName = "TextArea";

function measureLength(value: string, countGraphemes: boolean): number {
  return countGraphemes ? graphemeLength(value) : value.length;
}
