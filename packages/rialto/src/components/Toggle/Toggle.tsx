import { forwardRef, useRef, useState, type InputHTMLAttributes } from "react";
import { motion } from "framer-motion";
import { useMotionPreset, useStaticReducedMotion } from "../../providers/useMotionPreset";
import { Lock } from "lucide-react";
import { cn } from "../../utils/class-composer";
import { useDirection } from "../../hooks/useDirection";
import { useField } from "../../hooks/useField";
import { DisabledTooltip } from "../DisabledTooltip/DisabledTooltip";
import styles from "./Toggle.module.css";

/**
 * Binary on/off switch with a spring-animated sliding knob.
 * Renders as a checkbox with `role="switch"` — all standard input attributes are forwarded.
 *
 * @example
 * <Toggle label="Dark mode" checked={dark} onCheckedChange={setDark} />
 * <Toggle label="Notifications" />
 * <Toggle label="Maintenance" disabled />
 * @keyboard Space - Turns the switch on or off
 */
export interface ToggleProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "size"> {
  label?: string;
  /** Helper text or error message rendered below the toggle */
  hint?: string;
  /** Highlights the switch in error state and announces hint as role="alert" */
  error?: boolean;
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  /** Explains why the toggle is disabled. Shown in a tooltip; requires `disabled` to be true. */
  disabledReason?: string;
}

export const Toggle = forwardRef<HTMLInputElement, ToggleProps>(
  (
    {
      id: externalId,
      label,
      hint,
      error = false,
      required,
      checked,
      defaultChecked,
      onCheckedChange,
      onChange,
      disabled,
      disabledReason,
      className,
      "aria-describedby": ariaDescribedBy,
      "aria-invalid": ariaInvalid,
      ...props
    },
    ref
  ) => {
    const isControlled = checked !== undefined;
    const [uncontrolledChecked, setUncontrolledChecked] = useState(Boolean(defaultChecked));
    const isChecked = isControlled ? checked : uncontrolledChecked;
    const field = useField({ id: externalId, hint, error, required });
    const describedBy =
      [field.controlProps["aria-describedby"], ariaDescribedBy].filter(Boolean).join(" ") ||
      undefined;
    const isInvalid =
      error || (ariaInvalid !== undefined && ariaInvalid !== false && ariaInvalid !== "false");
    const resolvedAriaInvalid = ariaInvalid ?? field.controlProps["aria-invalid"];
    const motionPreset = useMotionPreset();
    const useStatic = useStaticReducedMotion(motionPreset.reduced);
    const wrapperRef = useRef<HTMLDivElement>(null);
    const dir = useDirection(wrapperRef);

    const inputProps = isControlled ? { checked } : { defaultChecked };

    return (
      <DisabledTooltip disabled={disabled} disabledReason={disabledReason}>
        <div
          ref={wrapperRef}
          className={cn(
            styles.wrapper,
            isInvalid && styles.error,
            hint && styles.withHint,
            className
          )}
          aria-disabled={disabled || undefined}
        >
          <label htmlFor={field.id} className={styles.control}>
            <input
              ref={ref}
              type="checkbox"
              role="switch"
              className={styles.input}
              disabled={disabled}
              onChange={(e) => {
                if (!isControlled) setUncontrolledChecked(e.target.checked);
                onCheckedChange?.(e.target.checked);
                onChange?.(e);
              }}
              {...props}
              id={field.id}
              required={field.controlProps.required}
              aria-checked={isChecked}
              aria-invalid={resolvedAriaInvalid}
              aria-describedby={describedBy}
              {...inputProps}
            />
            <span className={styles.track} data-checked={isChecked} aria-hidden="true">
              {useStatic ? (
                <div
                  className={styles.knob}
                  style={
                    isChecked
                      ? { transform: `translateX(${dir === "rtl" ? -20 : 20}px)` }
                      : undefined
                  }
                />
              ) : (
                <motion.div
                  className={styles.knob}
                  animate={{ x: isChecked ? (dir === "rtl" ? -20 : 20) : 0 }}
                  transition={motionPreset.spring}
                />
              )}
            </span>
            {label && <span className={styles.label}>{label}</span>}
          </label>
          {disabled && disabledReason && <Lock size={12} aria-hidden className={styles.lockIcon} />}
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

Toggle.displayName = "Toggle";
