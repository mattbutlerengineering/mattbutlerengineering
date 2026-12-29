import { forwardRef, useState, useRef, useCallback, useEffect } from "react";
import { motion, useMotionValue } from "framer-motion";
import { Lock } from "lucide-react";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { cn } from "../../utils/class-composer";
import { useDirection } from "../../hooks/useDirection";
import { useField } from "../../hooks/useField";
import { DisabledTooltip } from "../DisabledTooltip/DisabledTooltip";
import styles from "./Slider.module.css";

/**
 * Continuous range slider with a spring-animated knob, pointer drag, and keyboard support.
 * Works as both controlled (`value` + `onChange`) and uncontrolled (`defaultValue`).
 *
 * @example
 * <Slider label="Volume" min={0} max={100} value={vol} onChange={setVol} showValue />
 * <Slider label="Opacity" defaultValue={50} formatValue={(v) => `${v}%`} />
 * <Slider label="Brightness" disabled />
 * @keyboard Arrow keys - Change the value by one step
 * @keyboard Home / End - Sets the minimum or maximum
 * @keyboard PageUp / PageDown - Changes the value by a larger step
 */
export interface SliderProps {
  id?: string;
  name?: string;
  min?: number;
  max?: number;
  step?: number;
  value?: number;
  defaultValue?: number;
  onChange?: (value: number) => void;
  label?: string;
  hint?: string;
  error?: boolean;
  required?: boolean;
  /** When true and not required, shows "(optional)" after the label */
  showOptional?: boolean;
  /** Display the current numeric value beside the label */
  showValue?: boolean;
  /** Format the displayed value */
  formatValue?: (value: number) => string;
  disabled?: boolean;
  /** Explains why the slider is disabled. Shown in a tooltip; requires `disabled` to be true. */
  disabledReason?: string;
  className?: string;
  "aria-label"?: string;
}

function clamp(val: number, min: number, max: number) {
  return Math.min(max, Math.max(min, val));
}

function quantize(val: number, min: number, step: number) {
  if (!Number.isFinite(step) || !(step > 0)) return val;
  return Math.round((val - min) / step) * step + min;
}

/** Share of the track a PageUp/PageDown press travels before it is snapped to `step`. */
const PAGE_KEY_RANGE_FRACTION = 0.1;

/**
 * Distance a PageUp/PageDown press moves.
 *
 * Applying 10% of the range and then rounding the result onto `step` is not
 * symmetric: on a 30–80 slider with step 2, 50 + 5 snaps to 56 and 56 − 5 snaps to 52.
 * Snap the distance itself to a whole number of steps (at least one) first, so
 * the opposite key returns to the value it started from.
 */
function pageKeyDelta(min: number, max: number, step: number): number {
  if (!Number.isFinite(step) || !(step > 0) || !Number.isFinite(max - min) || !(max > min)) {
    return Number.isFinite(step) && step > 0 ? step : 0;
  }
  const steps = Math.max(1, Math.round(((max - min) * PAGE_KEY_RANGE_FRACTION) / step));
  return steps * step;
}

export const Slider = forwardRef<HTMLDivElement, SliderProps>(
  (
    {
      id,
      name,
      min = 0,
      max = 100,
      step = 1,
      value: controlledValue,
      defaultValue,
      onChange,
      label,
      hint,
      error = false,
      required,
      showOptional,
      showValue,
      formatValue = (v) => String(v),
      disabled,
      disabledReason,
      className,
      "aria-label": ariaLabel,
    },
    ref
  ) => {
    const { messages } = useRialtoLocale();
    const field = useField({ id, hint, error, required, showOptional });
    const trackRef = useRef<HTMLDivElement>(null);
    const [dragging, setDragging] = useState(false);
    const [internalValue, setInternalValue] = useState(defaultValue ?? min);
    const { spring } = useMotionPreset();
    const dir = useDirection(trackRef);

    const isControlled = controlledValue !== undefined;
    const rawValue = isControlled ? controlledValue : internalValue;
    const currentValue = Number.isFinite(rawValue) ? rawValue : min;
    const range = max - min;
    const percent =
      Number.isFinite(range) && range > 0 ? clamp(((currentValue - min) / range) * 100, 0, 100) : 0;

    // The knob rides a full-width overlay translated by a percentage translateX,
    // keeping the motion on the compositor (no `left` reflow) and needing no
    // measurement, so it is placed correctly on first paint. In RTL the knob is
    // anchored to the inline-start (right) edge via CSS, so the physical
    // translateX is negated to travel toward the inline-end.
    const signedPercent = dir === "rtl" ? -percent : percent;
    const knobX = useMotionValue(`${signedPercent}%`);

    useEffect(() => {
      knobX.set(`${signedPercent}%`);
    }, [signedPercent, knobX]);

    const setValue = useCallback(
      (raw: number) => {
        if (!Number.isFinite(raw)) return;
        const upper = max >= min ? max : min;
        const clamped = clamp(raw, min, upper);
        const quantized = clamp(quantize(clamped, min, step), min, upper);
        // Round to avoid floating point artifacts
        const rounded = Math.round(quantized * 1e10) / 1e10;
        if (!isControlled) setInternalValue(rounded);
        onChange?.(rounded);
      },
      [min, max, step, isControlled, onChange]
    );

    const getValueFromPointer = useCallback(
      (clientX: number) => {
        const track = trackRef.current;
        if (!track) return currentValue;
        const rect = track.getBoundingClientRect();
        if (rect.width <= 0) return currentValue;
        const rawRatio = (clientX - rect.left) / rect.width;
        const ratio = clamp(dir === "rtl" ? 1 - rawRatio : rawRatio, 0, 1);
        return min + ratio * (max - min);
      },
      [min, max, currentValue, dir]
    );

    const handlePointerDown = useCallback(
      (e: React.PointerEvent) => {
        if (disabled || e.button !== 0) return;
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        setDragging(true);
        setValue(getValueFromPointer(e.clientX));
      },
      [disabled, setValue, getValueFromPointer]
    );

    const handlePointerMove = useCallback(
      (e: React.PointerEvent) => {
        if (disabled || !dragging) return;
        setValue(getValueFromPointer(e.clientX));
      },
      [disabled, dragging, setValue, getValueFromPointer]
    );

    const handlePointerUp = useCallback(() => {
      setDragging(false);
    }, []);

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent) => {
        if (disabled) return;
        const effectiveStep = Number.isFinite(step) && step > 0 ? step : 0;
        const horizontalStep = dir === "rtl" ? -effectiveStep : effectiveStep;
        let newVal: number;
        switch (e.key) {
          case "ArrowRight":
            e.preventDefault();
            newVal = currentValue + horizontalStep;
            break;
          case "ArrowLeft":
            e.preventDefault();
            newVal = currentValue - horizontalStep;
            break;
          case "ArrowUp":
            e.preventDefault();
            newVal = currentValue + effectiveStep;
            break;
          case "ArrowDown":
            e.preventDefault();
            newVal = currentValue - effectiveStep;
            break;
          case "Home":
            e.preventDefault();
            newVal = min;
            break;
          case "End":
            e.preventDefault();
            newVal = max;
            break;
          case "PageUp":
            e.preventDefault();
            newVal = currentValue + pageKeyDelta(min, max, step);
            break;
          case "PageDown":
            e.preventDefault();
            newVal = currentValue - pageKeyDelta(min, max, step);
            break;
          default:
            return;
        }
        setValue(newVal);
      },
      [disabled, currentValue, step, min, max, setValue, dir]
    );

    return (
      <DisabledTooltip disabled={disabled} disabledReason={disabledReason}>
        <div ref={ref} className={cn(styles.wrapper, error && styles.error, className)}>
          {(label || showValue || (disabled && disabledReason)) && (
            <div className={styles.labelRow}>
              {label ? (
                <label {...field.labelProps} className={styles.label}>
                  {label}
                  {field.requiredMarker}
                  {field.showOptional && (
                    <span className={styles.optional}> {messages.optional}</span>
                  )}
                  {disabled && disabledReason && (
                    <Lock size={12} aria-hidden className={styles.lockIcon} />
                  )}
                </label>
              ) : (
                disabled &&
                disabledReason && <Lock size={12} aria-hidden className={styles.lockIcon} />
              )}
              {showValue && <span className={styles.value}>{formatValue(currentValue)}</span>}
            </div>
          )}
          <div
            ref={trackRef}
            className={styles.trackArea}
            aria-disabled={disabled || undefined}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onLostPointerCapture={handlePointerUp}
          >
            <div className={styles.track}>
              <div className={styles.fill} style={{ width: `${percent}%` }} />
            </div>

            {/* Hidden range input for accessibility */}
            <input
              {...field.controlProps}
              type="range"
              name={name}
              className={styles.input}
              min={min}
              max={max}
              step={step}
              value={currentValue}
              disabled={disabled}
              onChange={(e) => setValue(Number(e.target.value))}
              onKeyDown={handleKeyDown}
              aria-label={ariaLabel}
              aria-valuemin={min}
              aria-valuemax={max}
              aria-valuenow={currentValue}
              aria-valuetext={formatValue(currentValue)}
            />

            {/* Visual knob — the overlay spans the track so a percentage translateX
                positions the knob without animating layout. */}
            <motion.div
              className={styles.knobTrack}
              style={{ x: knobX }}
              animate={dragging ? undefined : { x: `${signedPercent}%` }}
              transition={dragging ? { duration: 0 } : spring}
            >
              <div className={styles.knob} data-dragging={dragging || undefined} />
            </motion.div>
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
        </div>
      </DisabledTooltip>
    );
  }
);

Slider.displayName = "Slider";
