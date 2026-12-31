import {
  forwardRef,
  useRef,
  useCallback,
  useEffect,
  useState,
  type InputHTMLAttributes,
} from "react";
import { Lock } from "lucide-react";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { cn, variantClass } from "../../utils/class-composer";
import { DisabledTooltip } from "../DisabledTooltip/DisabledTooltip";
import { useField } from "../../hooks/useField";
import styles from "./NumberInput.module.css";

/* ── Types ───────────────────────────────────── */

/**
 * Numeric input with increment/decrement stepper buttons and hold-to-repeat.
 * Always controlled — requires `value` and `onChange`. Stepper buttons and arrow keys
 * clamp on each press. Typed text stays as entered until the field commits (blur),
 * when it snaps to the `step` grid measured from `min` — whole numbers when both
 * are integers — and is clamped to `min`/`max`. A fractional `step` or `min`
 * keeps decimal values.
 *
 * @example
 * <NumberInput label="Quantity" value={qty} onChange={setQty} min={0} max={99} />
 * <NumberInput label="Price" value={price} onChange={setPrice} step={0.5} />
 * <NumberInput label="Count" value={count} onChange={setCount} size="small" />
 * @keyboard ArrowUp / ArrowDown - Steps the value; the step buttons are not tab stops
 */
export interface NumberInputProps extends Pick<
  InputHTMLAttributes<HTMLInputElement>,
  "id" | "name" | "required" | "readOnly"
> {
  value: number;
  /**
   * Called with the snapped, clamped numeric value when the field commits, or
   * when a stepper or arrow key changes it. Not called for each keystroke.
   */
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  /**
   * Increment/decrement amount. Commits snap to this grid (default 1, so a
   * typed decimal becomes a whole number). Use a fraction such as `0.5` to
   * keep decimal values.
   */
  step?: number;
  label?: string;
  hint?: string;
  error?: boolean;
  disabled?: boolean;
  /** Explains why the input is disabled. Shown in a tooltip; requires `disabled` to be true. */
  disabledReason?: string;
  /** When true and not required, shows "(optional)" after the label */
  showOptional?: boolean;
  size?: "small" | "default" | "large";
  className?: string;
}

/* ── Hold-to-repeat constants ────────────────── */
const INITIAL_DELAY = 400;
const REPEAT_INTERVAL = 80;

/** Decimal places implied by `step`: `1` → 0, `0.5` → 1, `1e-7` → 7. */
function stepPrecision(step: number): number {
  if (!Number.isFinite(step) || step === 0) return 0;
  const text = Math.abs(step).toString().toLowerCase();
  const expIndex = text.indexOf("e");
  if (expIndex !== -1) {
    const mantissa = text.slice(0, expIndex);
    const exponent = Number(text.slice(expIndex + 1));
    const dot = mantissa.indexOf(".");
    const mantissaPlaces = dot === -1 ? 0 : mantissa.length - dot - 1;
    return Math.max(0, mantissaPlaces - exponent);
  }
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : text.length - dot - 1;
}

function roundToPrecision(value: number, decimals: number): number {
  if (decimals <= 0) return Math.round(value);
  const factor = 10 ** Math.min(decimals, 12);
  return Math.round(value * factor) / factor;
}

/** Decimal places of the grid: `min` anchors it, so its places count too. */
function gridPrecision(step: number, min?: number): number {
  return Math.max(stepPrecision(step), stepPrecision(min ?? 0));
}

/**
 * Nearest multiple of `step`, measured from `min` when set (otherwise 0).
 * The result keeps the decimal places of `step` or `min`, whichever has more.
 */
function snapToStep(value: number, step: number, min?: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(step) || step <= 0) return value;
  const origin = min != null && Number.isFinite(min) ? min : 0;
  const stepsFromOrigin = Math.round((value - origin) / step);
  return roundToPrecision(origin + stepsFromOrigin * step, gridPrecision(step, min));
}

const POINT_DECIMAL = /^[+-]?\d*\.?\d*$/;
const COMMA_DECIMAL = /^[+-]?\d*[.,]?\d*$/;

/** Whether `locale` writes decimals with a comma. No locale means en-US. */
function usesDecimalComma(locale: string | undefined): boolean {
  return locale !== undefined && new Intl.NumberFormat(locale).format(1.5).includes(",");
}

/**
 * Number in an in-progress field, or null while it is empty or only a sign
 * or decimal point — the next keystroke can still complete those.
 */
function parseTypedNumber(raw: string): number | null {
  // Only a comma-decimal locale lets a comma into the draft.
  const trimmed = raw.trim().replace(",", ".");
  if (
    trimmed === "" ||
    trimmed === "-" ||
    trimmed === "+" ||
    trimmed === "." ||
    trimmed === "-." ||
    trimmed === "+."
  ) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/* ── Component ──────────────────────────────── */
export const NumberInput = forwardRef<HTMLDivElement, NumberInputProps>(
  (
    {
      value,
      onChange,
      min,
      max,
      step = 1,
      label,
      hint,
      error = false,
      disabled = false,
      disabledReason,
      showOptional: showOptionalProp,
      size = "default",
      className = "",
      required,
      id,
      ...rest
    },
    ref
  ) => {
    const { locale, messages } = useRialtoLocale();
    const field = useField({ id, hint, error, required, showOptional: showOptionalProp });
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
    /** In-progress text. Null once the field is showing the committed `value`. */
    const [draft, setDraft] = useState<string | null>(null);
    const [adjustmentAnnouncement, setAdjustmentAnnouncement] = useState("");
    // Mirrors `draft` so a stepper press and the blur it causes can't both commit.
    const draftRef = useRef<string | null>(null);
    // Last value this field emitted. A blur commits before the click that
    // caused it, and the parent `value` may not have re-rendered yet. Follow
    // `value` only when the parent actually changes it, so that render does
    // not wipe a commit the parent has not applied.
    const committedRef = useRef(value);
    const seenValueRef = useRef(value);
    if (seenValueRef.current !== value) {
      seenValueRef.current = value;
      committedRef.current = value;
    }
    const setDraftText = useCallback((next: string | null) => {
      draftRef.current = next;
      setDraft(next);
    }, []);

    const clamp = useCallback(
      (v: number) => {
        let clamped = v;
        if (min != null) clamped = Math.max(min, clamped);
        if (max != null) clamped = Math.min(max, clamped);
        return clamped;
      },
      [min, max]
    );

    const quantize = useCallback(
      (v: number) => clamp(snapToStep(v, step, min)),
      [clamp, step, min]
    );

    /** Committed value a step should start from, dropping any in-progress text. */
    const baseForStep = useCallback((): number => {
      const raw = draftRef.current;
      if (raw === null) return committedRef.current;
      setDraftText(null);
      const parsed = parseTypedNumber(raw);
      const next = parsed === null ? committedRef.current : quantize(parsed);
      committedRef.current = next;
      return next;
    }, [quantize, setDraftText]);

    const stepBy = useCallback(
      (direction: 1 | -1) => {
        const next = quantize(baseForStep() + direction * step);
        committedRef.current = next;
        setAdjustmentAnnouncement("");
        onChange(next);
      },
      [onChange, quantize, baseForStep, step]
    );

    const increment = useCallback(() => stepBy(1), [stepBy]);
    const decrement = useCallback(() => stepBy(-1), [stepBy]);

    /* ── Hold-to-repeat ──────────────────────── */
    const stopRepeat = useCallback(() => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (intervalRef.current) clearInterval(intervalRef.current);
      timerRef.current = null;
      intervalRef.current = null;
    }, []);

    const startRepeat = useCallback(
      (event: React.PointerEvent, action: () => void) => {
        // A right or middle click is not a press, and its context menu can swallow the release.
        if (event.button !== 0) return;
        // A second finger can press before the first lifts. Without this its timers
        // overwrite the first press's, which nothing can then clear.
        stopRepeat();
        action();
        timerRef.current = setTimeout(() => {
          intervalRef.current = setInterval(action, REPEAT_INTERVAL);
        }, INITIAL_DELAY);
      },
      [stopRepeat]
    );

    useEffect(() => stopRepeat, [stopRepeat]);

    /* ── Direct input — clamp when the field commits, not per keystroke ── */
    const typed = usesDecimalComma(locale) ? COMMA_DECIMAL : POINT_DECIMAL;
    const handleInputChange = useCallback(
      (e: React.ChangeEvent<HTMLInputElement>) => {
        // type="text" so a leading "-" or "0" survives until blur. A number input
        // sanitizes both, which is what made "-5" and "07" clamp a digit at a time.
        const raw = e.target.value;
        if (raw !== "" && !typed.test(raw)) return;
        setAdjustmentAnnouncement("");
        setDraftText(raw);
      },
      [setDraftText, typed]
    );

    const handleBlur = useCallback(() => {
      const raw = draftRef.current;
      if (raw === null) return;
      setDraftText(null);
      const parsed = parseTypedNumber(raw);
      if (parsed === null) return;
      const next = quantize(parsed);
      committedRef.current = next;
      setAdjustmentAnnouncement(next !== parsed ? messages.valueAdjusted(String(next)) : "");
      if (next !== value) onChange(next);
    }, [quantize, value, onChange, setDraftText, messages]);

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent) => {
        if (rest.readOnly) return;
        if (e.key === "Enter") {
          // Commit before the form submits; the default action stays.
          handleBlur();
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          increment();
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          decrement();
        }
      },
      [increment, decrement, handleBlur, rest.readOnly]
    );

    const parsedDraft = draft === null ? null : parseTypedNumber(draft);
    const live = parsedDraft === null ? value : clamp(parsedDraft);
    const atMin = min != null && live <= min;
    const atMax = max != null && live >= max;
    const shown =
      draft ?? (typeof value === "number" && Number.isFinite(value) ? String(value) : "");

    const wrapperClasses = cn(
      styles.wrapper,
      variantClass(styles, size, "default"),
      error && styles.error,
      className
    );

    return (
      <DisabledTooltip disabled={disabled} disabledReason={disabledReason}>
        <div ref={ref} className={wrapperClasses}>
          {label && (
            <label {...field.labelProps} className={styles.label}>
              {label}
              {field.requiredMarker}
              {field.showOptional && <span className={styles.optional}> {messages.optional}</span>}
              {disabled && disabledReason && (
                <Lock size={12} aria-hidden className={styles.lockIcon} />
              )}
            </label>
          )}
          <div className={styles.control}>
            <button
              type="button"
              className={cn(styles.stepper, styles.decrement)}
              disabled={disabled || rest.readOnly || atMin}
              tabIndex={-1}
              aria-label={messages.decrease}
              onPointerDown={(event) => startRepeat(event, decrement)}
              onPointerUp={stopRepeat}
              onPointerLeave={stopRepeat}
            >
              <svg className={styles.stepperIcon} viewBox="0 0 14 14">
                <line x1="3" y1="7" x2="11" y2="7" />
              </svg>
            </button>
            <input
              {...field.controlProps}
              type="text"
              role="spinbutton"
              aria-valuenow={typeof live === "number" && Number.isFinite(live) ? live : undefined}
              aria-valuemin={min}
              aria-valuemax={max}
              inputMode={gridPrecision(step, min) === 0 ? "numeric" : "decimal"}
              className={styles.input}
              value={shown}
              onChange={handleInputChange}
              onBlur={handleBlur}
              onKeyDown={handleKeyDown}
              min={min}
              max={max}
              step={step}
              disabled={disabled}
              readOnly={rest.readOnly}
              {...rest}
            />
            <button
              type="button"
              className={cn(styles.stepper, styles.increment)}
              disabled={disabled || rest.readOnly || atMax}
              tabIndex={-1}
              aria-label={messages.increase}
              onPointerDown={(event) => startRepeat(event, increment)}
              onPointerUp={stopRepeat}
              onPointerLeave={stopRepeat}
            >
              <svg className={styles.stepperIcon} viewBox="0 0 14 14">
                <line x1="3" y1="7" x2="11" y2="7" />
                <line x1="7" y1="3" x2="7" y2="11" />
              </svg>
            </button>
          </div>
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
          <span {...field.liveRegionProps}>{adjustmentAnnouncement}</span>
        </div>
      </DisabledTooltip>
    );
  }
);
NumberInput.displayName = "NumberInput";
