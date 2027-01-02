import { forwardRef, useCallback, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Clock } from "lucide-react";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { Popover } from "../Popover/Popover";
import { Input } from "../Input/Input";
import { cn } from "../../utils/class-composer";
import { TimeList } from "./TimeList";
import { formatTimeDisplay } from "./time-grid";
import styles from "./TimePicker.module.css";

type Placement = "top" | "bottom" | "left" | "right";

/** Default interval — matches the reservation slot-interval domain default. */
const DEFAULT_STEP_MINUTES = 15;

/**
 * A time field: a read-only trigger {@link Input} that opens a {@link Popover}
 * containing a listbox of interval slots. Controlled via a 24h `HH:mm` string —
 * no `Date` objects cross the public boundary. The list opens on click, Enter,
 * Space or ArrowDown, with the selected time active. Selecting a time (or
 * pressing Escape) closes the popover and returns focus to the trigger.
 * Tab / Shift+Tab close the list without changing the value and move focus on,
 * matching Combobox, Select, and Autocomplete.
 *
 * @example
 * const [time, setTime] = useState<string | null>(null);
 * <TimePicker label="Arrival" value={time} onChange={setTime} step={30} min="09:00" />
 * @keyboard Enter / Space / ArrowDown - Opens the list from the field
 * @keyboard ArrowDown / ArrowUp - Moves through the times
 * @keyboard Home / End - Moves to the first or last time
 * @keyboard Enter / Space - Picks the focused time
 * @keyboard Escape - Closes the list
 * @keyboard Tab / Shift+Tab - Closes the list and moves on
 * @keyboard focus - Moves into the list on open, returns to the trigger on close
 */
export interface TimePickerProps {
  /** Selected time as a 24h `HH:mm` string, or `null` when empty. */
  value: string | null;
  /** Called with the newly selected time (`HH:mm`). */
  onChange: (value: string | null) => void;
  /** Interval between slots, in minutes. Defaults to 15. */
  step?: number;
  /** Earliest selectable time (`HH:mm`, inclusive). */
  min?: string;
  /** Latest selectable time (`HH:mm`, inclusive). */
  max?: string;
  /**
   * Predicate deciding whether a time is disabled. When supplied it is
   * authoritative and wins over `min`/`max`.
   */
  isTimeDisabled?: (time: string) => boolean;
  /** BCP-47 locale for the formatted trigger value and slot labels. */
  locale?: string;
  /** Helper or error text rendered below the field; it describes the input. */
  hint?: string;
  /** Marks the field invalid and announces `hint` as an alert. */
  error?: boolean;
  /** Label rendered above the trigger input. */
  label?: string;
  /** Placeholder shown on the trigger input when no time is selected. */
  placeholder?: string;
  /** Popover placement relative to the trigger. */
  placement?: Placement;
  /** Trigger input id (associates the label). */
  id?: string;
  className?: string;
  /** Control height: `sm` 32px, `md` 40px (default), `lg` 48px (ADR-108). */
  size?: "sm" | "md" | "lg";
}

export const TimePicker = forwardRef<HTMLDivElement, TimePickerProps>(function TimePicker(
  {
    value,
    onChange,
    step = DEFAULT_STEP_MINUTES,
    min,
    max,
    isTimeDisabled,
    locale: localeProp,
    label,
    placeholder,
    placement = "bottom",
    id,
    className,
    hint,
    error,
    size,
  },
  ref
) {
  const { locale: contextLocale, messages } = useRialtoLocale();
  const locale = localeProp ?? contextLocale;
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLInputElement>(null);

  const handleSelect = useCallback(
    (next: string) => {
      onChange(next);
      setOpen(false);
    },
    [onChange]
  );

  const handleTabOut = useCallback(() => {
    // Park focus on the trigger so Tab continues from the field. Close
    // synchronously so the Popover's focus trap is gone before the key reaches
    // document, while an enclosing Dialog's trap still handles it.
    triggerRef.current?.focus();
    // eslint-disable-next-line @eslint-react/dom-no-flush-sync -- the trap must unmount before this keydown reaches document
    flushSync(() => setOpen(false));
  }, []);

  const display = value ? formatTimeDisplay(value, locale) : "";

  const trigger = (
    <Input
      ref={triggerRef}
      id={id}
      size={size}
      label={label}
      value={display}
      placeholder={placeholder}
      readOnly
      error={error}
      hint={hint}
      role="combobox"
      endIcon={<Clock size={16} />}
      aria-label={label ? undefined : messages.chooseTime}
      // The popover opens on click, Enter or Space; ArrowDown opens it too (the
      // APG combobox pattern). Once open, focus is in the list, which roves.
      onKeyDown={(event) => {
        if (event.key === "ArrowDown" && !open) {
          event.preventDefault();
          setOpen(true);
        }
      }}
    />
  );

  return (
    <div ref={ref} className={cn(styles.wrapper, className)}>
      <Popover open={open} onOpenChange={setOpen} trigger={trigger} placement={placement}>
        <div role="presentation" className={styles.panel}>
          <TimeList
            value={value}
            onChange={handleSelect}
            step={step}
            min={min}
            max={max}
            isTimeDisabled={isTimeDisabled}
            locale={locale}
            label={label ?? messages.chooseTime}
            onTabOut={handleTabOut}
          />
        </div>
      </Popover>
    </div>
  );
});

TimePicker.displayName = "TimePicker";
