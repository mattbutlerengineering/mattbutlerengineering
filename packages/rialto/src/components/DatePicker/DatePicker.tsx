import {
  forwardRef,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Calendar as CalendarIcon } from "lucide-react";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { FOCUSABLE_SELECTOR } from "../../hooks/useFocusTrap";
import { Popover } from "../Popover/Popover";
import { Input, type InputProps } from "../Input/Input";
import { Calendar } from "../Calendar/Calendar";
import { cn } from "../../utils/class-composer";
import { bindCalendarFit } from "./fit-below";
import { useTypedDate } from "./useTypedDate";
import styles from "./DatePicker.module.css";

function isReachable(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.closest("[hidden], [inert]")) return false;
  const view = el.ownerDocument.defaultView;
  if (!view) return true;
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    const style = view.getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}

/** Tabbable controls under `root`, in document order. */
function tabbableIn(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isReachable);
}

/**
 * After the calendar closes, land on the control Tab would have reached from
 * the field. An enclosing Dialog wraps; the page does not.
 */
function moveFocusFromTrigger(trigger: HTMLElement, backwards: boolean): void {
  const dialog = trigger.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]');
  const scope = dialog ?? trigger.ownerDocument.body;
  const items = tabbableIn(scope);
  const index = items.indexOf(trigger);
  if (index === -1) {
    trigger.focus();
    return;
  }
  if (backwards) {
    const previous = items[index - 1] ?? (dialog ? items[items.length - 1] : undefined);
    (previous ?? trigger).focus();
    return;
  }
  const next = items[index + 1] ?? (dialog ? items[0] : undefined);
  (next ?? trigger).focus();
}

/**
 * The sheet is a child of the popover panel so its layout effect runs before
 * the panel is measured and placed. That is what lets a slightly-too-tall
 * month stay under the field instead of flipping over the page title.
 */
function CalendarSheet({
  children,
  fitBelow,
  onKeyDown,
}: {
  children: ReactNode;
  fitBelow: boolean;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    // The fit only knows how to make room under the field.
    if (!sheet || !fitBelow) return;
    return bindCalendarFit(sheet);
  }, [fitBelow]);
  return (
    <div
      ref={sheetRef}
      role="presentation"
      className={styles.panel}
      data-calendar-sheet=""
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  );
}

type Placement = "top" | "bottom" | "left" | "right";

/**
 * A date field: a read-only trigger {@link Input} that opens a {@link Popover}
 * containing an inline {@link Calendar}. Controlled via an ISO `yyyy-mm-dd`
 * string — no `Date` objects cross the public boundary. Selecting a date (or
 * pressing Escape) closes the popover and returns focus to the trigger. On
 * open, focus lands on the selected day, or today when nothing is selected.
 * Pass `editable` to let the date be typed as well.
 * `Calendar` and `DateRange` share this same ISO-string vocabulary, per
 * ADR-024 (`docs/adr/ADR-024-date-value-vocabulary.md`).
 *
 * @example
 * const [date, setDate] = useState<string | null>(null);
 * <DatePicker label="Check-in" value={date} onChange={setDate} min="2026-01-01" />
 * <DatePicker label="Check-out" value={end} onChange={setEnd} editable defaultMonth={date ?? undefined} />
 * @keyboard Enter / Space - Opens the calendar from a read-only field
 * @keyboard ArrowDown - Opens the calendar from an editable field
 * @keyboard Enter - In an editable field, commits the typed date
 * @keyboard Escape - Closes the calendar
 * @keyboard Tab / Shift+Tab - Moves among the calendar controls, then closes and moves on
 * @keyboard focus - Moves into the calendar grid on open, returns to the trigger on close
 */
export interface DatePickerProps {
  /** Selected date as a `yyyy-mm-dd` ISO string, or `null` when empty. */
  value: string | null;
  /** Called with the newly selected date (`yyyy-mm-dd`). */
  onChange: (value: string | null) => void;
  /** Earliest selectable date (`yyyy-mm-dd`, inclusive). */
  min?: string;
  /** Latest selectable date (`yyyy-mm-dd`, inclusive). */
  max?: string;
  /**
   * Predicate deciding whether a date is disabled. When supplied it is
   * authoritative for each day and wins over `min`/`max`, which still bound
   * the months the calendar can reach.
   */
  isDateDisabled?: (isoDate: string) => boolean;
  /**
   * Let a date be typed into the field. Text is read on Enter or blur in the
   * field's locale: ISO `yyyy-mm-dd`, the locale's numeric order (`6/20/2024`),
   * or a month name with a day (`Jun 20, 2024`); without a year it is the next
   * such date from today. Text that is not a date, or a date that `min`, `max`
   * or `isDateDisabled` refuses, stays in the field with a problem beneath it
   * and `onChange(null)`. The calendar then opens on ArrowDown or from the
   * calendar button, not on a click in the field. Defaults to `false`.
   */
  editable?: boolean;
  /**
   * A date (`yyyy-mm-dd`) whose month the calendar opens on while `value` is
   * empty, e.g. the start date for an end-date field.
   */
  defaultMonth?: string;
  /** BCP-47 locale for month/weekday labels and the formatted trigger value. */
  locale?: string;
  /** First day of the week, 0 (Sunday) … 6. Defaults to the locale, then Monday. */
  weekStartsOn?: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  /** Helper or error text rendered below the field; it describes the input. */
  hint?: string;
  /** Marks the field invalid and announces `hint` as an alert. */
  error?: boolean;
  /** Label rendered above the trigger input. */
  label?: string;
  /** Placeholder shown on the trigger input when no date is selected. */
  placeholder?: string;
  /** Popover placement relative to the trigger. */
  placement?: Placement;
  /** Trigger input id (associates the label). */
  id?: string;
  /** Disables the field and prevents opening the calendar popover. */
  disabled?: boolean;
  /** Explains why the field is disabled. Shown in a tooltip; requires `disabled` to be true. */
  disabledReason?: string;
  /** Marks the field required and shows the required marker on the label. */
  required?: boolean;
  /** When true and not required, shows "(optional)" after the label. */
  showOptional?: boolean;
  className?: string;
  /** Control height: `sm` 32px, `md` 40px (default), `lg` 48px (ADR-107). */
  size?: "sm" | "md" | "lg";
}

export const DatePicker = forwardRef<HTMLDivElement, DatePickerProps>(function DatePicker(
  {
    value,
    onChange,
    min,
    max,
    isDateDisabled,
    editable = false,
    defaultMonth,
    locale: localeProp,
    weekStartsOn,
    label,
    placeholder,
    placement = "bottom",
    id,
    disabled,
    disabledReason,
    required,
    showOptional,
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
  const typed = useTypedDate({ value, onChange, locale, min, max, isDateDisabled, messages });
  const { discard } = typed;

  const handleSelect = useCallback(
    (next: string | null) => {
      discard();
      onChange(next);
      setOpen(false);
    },
    [discard, onChange]
  );

  const handleCalendarKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const panel = event.currentTarget.closest<HTMLElement>('[role="dialog"]');
    if (!panel) return;
    const focusable = tabbableIn(panel);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const leaving = event.shiftKey
      ? document.activeElement === first
      : document.activeElement === last;
    if (!leaving) return;
    // Stop the Popover trap from wrapping, close, then move from the field.
    // The calendar is portaled, so native Tab would otherwise leave from the
    // panel rather than from the trigger. The date stays as it was.
    event.preventDefault();
    event.stopPropagation();
    const trigger = triggerRef.current;
    const backwards = event.shiftKey;
    setOpen(false);
    queueMicrotask(() => {
      if (trigger) moveFocusFromTrigger(trigger, backwards);
    });
  };

  // The popover toggles on any click, Enter or Space that reaches it from the
  // trigger. A field being typed into keeps those for itself, and opens the
  // calendar on ArrowDown or from the calendar button instead.
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      // Read the text first, so the calendar opens on the date just typed.
      typed.commit();
      setOpen(true);
    } else if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      typed.commit();
    } else if (event.key === " ") {
      event.stopPropagation();
    }
  };

  // A read-only field gets none of the typing props, so it renders as it always has.
  const typing: InputProps = editable
    ? {
        autoComplete: "off",
        // A problem with the typed text is newer than the caller's error.
        error: typed.problem !== null || error,
        hint: typed.problem ?? hint,
        onChange: (event) => typed.type(event.target.value),
        onBlur: typed.commit,
        onClick: (event) => event.stopPropagation(),
        onKeyDown: handleKeyDown,
        endIcon: (
          <button
            type="button"
            disabled={disabled}
            // ArrowDown in the field is the keyboard path; this keeps one tab stop.
            tabIndex={-1}
            className={styles.calendarButton}
            aria-label={messages.chooseDate}
          >
            <CalendarIcon size={16} aria-hidden="true" />
          </button>
        ),
      }
    : { readOnly: true, error, hint, endIcon: <CalendarIcon size={16} /> };

  const trigger = (
    <Input
      ref={triggerRef}
      id={id}
      size={size}
      label={label}
      value={typed.text}
      placeholder={placeholder}
      disabled={disabled}
      disabledReason={disabledReason}
      required={required}
      showOptional={showOptional}
      role="combobox"
      aria-label={label ? undefined : messages.chooseDate}
      {...typing}
    />
  );

  return (
    <div ref={ref} className={cn(styles.wrapper, className)}>
      <Popover
        solid
        open={disabled ? false : open}
        onOpenChange={(next) => {
          if (!disabled) setOpen(next);
        }}
        trigger={trigger}
        placement={placement}
      >
        <CalendarSheet fitBelow={placement === "bottom"} onKeyDown={handleCalendarKeyDown}>
          <Calendar
            value={value}
            onChange={handleSelect}
            min={min}
            max={max}
            isDateDisabled={isDateDisabled}
            defaultMonth={defaultMonth}
            locale={locale}
            weekStartsOn={weekStartsOn}
          />
        </CalendarSheet>
      </Popover>
    </div>
  );
});

DatePicker.displayName = "DatePicker";
