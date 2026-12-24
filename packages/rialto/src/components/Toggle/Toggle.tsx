import { forwardRef, useId, useRef, useState, type InputHTMLAttributes } from "react";
import { motion } from "framer-motion";
import { useMotionPreset, useStaticReducedMotion } from "../../providers/useMotionPreset";
import { Lock } from "lucide-react";
import { cn } from "../../utils/class-composer";
import { useDirection } from "../../hooks/useDirection";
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
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  /** Explains why the toggle is disabled. Shown in a tooltip; requires `disabled` to be true. */
  disabledReason?: string;
}

export const Toggle = forwardRef<HTMLInputElement, ToggleProps>(
  (
    {
      label,
      checked,
      defaultChecked,
      onCheckedChange,
      onChange,
      disabled,
      disabledReason,
      className,
      ...props
    },
    ref
  ) => {
    const isControlled = checked !== undefined;
    const [uncontrolledChecked, setUncontrolledChecked] = useState(Boolean(defaultChecked));
    const isChecked = isControlled ? checked : uncontrolledChecked;
    const autoId = useId();
    const id = props.id ?? autoId;
    const motionPreset = useMotionPreset();
    const useStatic = useStaticReducedMotion(motionPreset.reduced);
    const wrapperRef = useRef<HTMLDivElement>(null);
    const dir = useDirection(wrapperRef);

    const inputProps = isControlled ? { checked } : { defaultChecked };

    return (
      <DisabledTooltip disabled={disabled} disabledReason={disabledReason}>
        <div
          ref={wrapperRef}
          className={cn(styles.wrapper, className)}
          aria-disabled={disabled || undefined}
        >
          <input
            ref={ref}
            type="checkbox"
            role="switch"
            id={id}
            className={styles.input}
            disabled={disabled}
            aria-checked={isChecked}
            onChange={(e) => {
              if (!isControlled) setUncontrolledChecked(e.target.checked);
              onCheckedChange?.(e.target.checked);
              onChange?.(e);
            }}
            {...props}
            {...inputProps}
          />
          <label htmlFor={id} className={styles.track} data-checked={isChecked} aria-hidden="true">
            {useStatic ? (
              <div
                className={styles.knob}
                style={
                  isChecked ? { transform: `translateX(${dir === "rtl" ? -20 : 20}px)` } : undefined
                }
              />
            ) : (
              <motion.div
                className={styles.knob}
                animate={{ x: isChecked ? (dir === "rtl" ? -20 : 20) : 0 }}
                transition={motionPreset.spring}
              />
            )}
          </label>
          {label && (
            <label htmlFor={id} className={styles.label}>
              {label}
            </label>
          )}
          {disabled && disabledReason && <Lock size={12} aria-hidden className={styles.lockIcon} />}
        </div>
      </DisabledTooltip>
    );
  }
);

Toggle.displayName = "Toggle";
