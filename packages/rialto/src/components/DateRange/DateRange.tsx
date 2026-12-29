import { forwardRef, useCallback, useEffect, useRef, useState, type HTMLAttributes } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import { useDirection } from "../../hooks/useDirection";
import { cn } from "../../utils/class-composer";
import {
  addDays,
  addMonthsToIso,
  addMonthsToMonth,
  boundIso,
  buildWeeks,
  clampIsoToBounds,
  daysInMonth,
  localToday,
  monthIntersectsBounds,
  monthLabel,
  monthOfIso,
  parseIsoDate,
  resolveWeekStart,
  startOfWeek,
  toIsoDate,
  weekdayLabels,
  type CalendarMonth,
} from "../Calendar/date-grid";
import styles from "./DateRange.module.css";

/** A selected date range as `yyyy-mm-dd` ISO strings. Either endpoint may be
 * `null` while a range is being picked. Matches the ISO-string vocabulary
 * `Calendar`/`DatePicker` use, per ADR-024
 * (`docs/adr/ADR-024-date-value-vocabulary.md`). */
export interface DateRangeValue {
  readonly start: string | null;
  readonly end: string | null;
}

/* ── Component ─────────────────────────────────────────────────────────────── */

/**
 * Inline, locale-aware month grid for date-range selection. Controlled via a
 * {@link DateRangeValue} of ISO `yyyy-mm-dd` strings — no `Date` objects
 * cross the public boundary, per ADR-024
 * (`docs/adr/ADR-024-date-value-vocabulary.md`), which unifies the value
 * contract across `Calendar`/`DatePicker`/`DateRange`.
 *
 * @example
 * const [range, setRange] = useState<DateRangeValue>({ start: null, end: null });
 * <DateRange value={range} onChange={setRange} />
 * @keyboard ArrowLeft / ArrowRight - Moves one day (mirrored in right-to-left)
 * @keyboard ArrowUp / ArrowDown - Moves one week
 * @keyboard Home / End - Moves to the start or end of the week
 * @keyboard PageUp / PageDown - Moves one month
 * @keyboard Enter / Space - Sets the start of the range, then its end
 * @keyboard focus - The grid is one tab stop
 */
export interface DateRangeProps extends Omit<HTMLAttributes<HTMLDivElement>, "onChange"> {
  /** The selected range. `end` is `null` while the second endpoint is being picked. */
  value: DateRangeValue;
  /** Called with the next range. Endpoints are always ordered (`start` ≤ `end`). */
  onChange: (value: DateRangeValue) => void;
  /** Earliest selectable date (`yyyy-mm-dd`, inclusive). */
  min?: string;
  /** Latest selectable date (`yyyy-mm-dd`, inclusive). */
  max?: string;
  /**
   * Predicate deciding whether a date is disabled. When supplied it is
   * authoritative and wins over `min`/`max`; range bounds apply only when no
   * predicate is given.
   */
  isDateDisabled?: (isoDate: string) => boolean;
  /** BCP-47 locale for month/weekday labels. */
  locale?: string;
  /** First day of the week, 0 (Sunday) … 6. Defaults to the locale, then Monday. */
  weekStartsOn?: 0 | 1 | 2 | 3 | 4 | 5 | 6;
}

function initialMonth(
  startIso: string | null,
  today: string,
  min: string | undefined,
  max: string | undefined
): CalendarMonth {
  if (startIso) return monthOfIso(startIso);
  if (min && today < min) return monthOfIso(min);
  if (max && today > max) return monthOfIso(max);
  return monthOfIso(today);
}

function clampToBounds(iso: string, min: string | undefined, max: string | undefined): string {
  if (min && iso < min) return min;
  if (max && iso > max) return max;
  return iso;
}

function initialFocus(
  startIso: string | null,
  month: CalendarMonth,
  today: string,
  min: string | undefined,
  max: string | undefined
): string {
  if (startIso) return startIso;
  const todayMonth = monthOfIso(today);
  const candidate =
    todayMonth.year === month.year && todayMonth.month === month.month
      ? today
      : toIsoDate(month.year, month.month, 1);
  const clamped = clampToBounds(candidate, min, max);
  const clampedMonth = monthOfIso(clamped);
  if (clampedMonth.year === month.year && clampedMonth.month === month.month) return clamped;
  return candidate;
}

export const DateRange = forwardRef<HTMLDivElement, DateRangeProps>(function DateRange(
  {
    value,
    onChange,
    min,
    max,
    isDateDisabled,
    locale: localeProp,
    weekStartsOn,
    className,
    ...rest
  },
  ref
) {
  const gridRef = useRef<HTMLDivElement>(null);
  const pendingFocusRef = useRef(false);
  const dir = useDirection(gridRef);
  const today = localToday();

  const startIso = value.start;
  const endIso = value.end;

  const { locale: contextLocale, messages } = useRialtoLocale();
  const locale = localeProp ?? contextLocale;
  const weekStart = resolveWeekStart(locale, weekStartsOn);

  // Visible month is derived once (lazy init) then changed only in event
  // handlers — never synced from a `useEffect` body (a Rialto rendering rule).
  const [visibleMonth, setVisibleMonth] = useState<CalendarMonth>(() =>
    initialMonth(startIso, today, min, max)
  );
  const [focusedDate, setFocusedDate] = useState<string>(() =>
    initialFocus(startIso, initialMonth(startIso, today, min, max), today, min, max)
  );
  // The hovered day drives the in-progress range preview (mouse); keyboard nav
  // falls back to `focusedDate`.
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);

  const isDisabled = useCallback(
    (iso: string): boolean => {
      if (isDateDisabled) return isDateDisabled(iso);
      if (min && iso < min) return true;
      if (max && iso > max) return true;
      return false;
    },
    [isDateDisabled, min, max]
  );

  // A predicate replaces min/max for which days, and therefore which months,
  // can be reached. Day disabling already treats the predicate as authoritative.
  const rangeMin = isDateDisabled ? null : boundIso(min);
  const rangeMax = isDateDisabled ? null : boundIso(max);

  // Move DOM focus onto the roving day only after a keyboard navigation — a
  // mount-guarded effect (never requestAnimationFrame, which testing-library
  // does not await). No setState here, per the Rialto rule.
  useEffect(() => {
    if (!pendingFocusRef.current) return;
    pendingFocusRef.current = false;
    const target = gridRef.current?.querySelector<HTMLElement>(`[data-date="${focusedDate}"]`);
    target?.focus();
  }, [focusedDate]);

  const selectDay = useCallback(
    (iso: string) => {
      if (isDisabled(iso)) return;
      setFocusedDate(iso);
      // Fresh selection when nothing is picked yet, or a complete range exists.
      if (!startIso || endIso) {
        onChange({ start: iso, end: null });
        return;
      }
      // Second endpoint — order so start ≤ end (same-day range allowed).
      const [lo, hi] = startIso <= iso ? [startIso, iso] : [iso, startIso];
      onChange({ start: lo, end: hi });
    },
    [isDisabled, startIso, endIso, onChange]
  );

  const goToMonth = useCallback(
    (delta: number) => {
      const next = addMonthsToMonth(visibleMonth, delta);
      if (!monthIntersectsBounds(next, rangeMin, rangeMax)) return;
      const parts = parseIsoDate(focusedDate) ?? { year: next.year, month: next.month + 1, day: 1 };
      const day = Math.min(parts.day, daysInMonth(next.year, next.month));
      const landed = clampIsoToBounds(toIsoDate(next.year, next.month, day), rangeMin, rangeMax);
      setVisibleMonth(monthOfIso(landed));
      setFocusedDate(landed);
    },
    [visibleMonth, focusedDate, rangeMin, rangeMax]
  );

  const moveFocus = useCallback(
    (next: string) => {
      const landed = clampIsoToBounds(next, rangeMin, rangeMax);
      pendingFocusRef.current = true;
      setFocusedDate(landed);
      setVisibleMonth((current) => {
        const target = monthOfIso(landed);
        return target.year === current.year && target.month === current.month ? current : target;
      });
    },
    [rangeMin, rangeMax]
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const forward = dir === "rtl" ? -1 : 1;
    let next: string;

    switch (event.key) {
      case "ArrowRight":
        next = addDays(focusedDate, forward);
        break;
      case "ArrowLeft":
        next = addDays(focusedDate, -forward);
        break;
      case "ArrowDown":
        next = addDays(focusedDate, 7);
        break;
      case "ArrowUp":
        next = addDays(focusedDate, -7);
        break;
      case "Home":
        next = startOfWeek(focusedDate, weekStart);
        break;
      case "End":
        next = addDays(startOfWeek(focusedDate, weekStart), 6);
        break;
      case "PageUp":
        next = addMonthsToIso(focusedDate, -1);
        break;
      case "PageDown":
        next = addMonthsToIso(focusedDate, 1);
        break;
      default:
        return;
    }

    event.preventDefault();
    moveFocus(next);
  };

  const weekdays = weekdayLabels(locale, weekStart);
  const weeks = buildWeeks(visibleMonth, weekStart);
  const label = monthLabel(visibleMonth, locale);
  const previousDisabled = !monthIntersectsBounds(
    addMonthsToMonth(visibleMonth, -1),
    rangeMin,
    rangeMax
  );
  const nextDisabled = !monthIntersectsBounds(
    addMonthsToMonth(visibleMonth, 1),
    rangeMin,
    rangeMax
  );

  // Committed range (drives aria-selected), always normalised start ≤ end.
  const committed = normaliseRange(startIso, endIso);
  const selLo = committed?.lo ?? null;
  const selHi = committed?.hi ?? null;

  // While picking the end, preview the span from start to the hovered/focused day.
  const inProgress = Boolean(startIso) && !endIso;
  const previewEnd = inProgress ? (hoveredDate ?? focusedDate) : null;
  let hlLo = selLo;
  let hlHi = selHi;
  if (inProgress && startIso && previewEnd && !isDisabled(previewEnd)) {
    hlLo = startIso <= previewEnd ? startIso : previewEnd;
    hlHi = startIso <= previewEnd ? previewEnd : startIso;
  }

  return (
    <div ref={ref} className={cn(styles.calendar, className)} {...rest}>
      <div className={styles.header}>
        <button
          type="button"
          className={styles.navButton}
          onClick={() => goToMonth(-1)}
          aria-label={messages.previousMonth}
          disabled={previousDisabled}
          aria-disabled={previousDisabled || undefined}
          // In an overlay's focus trap, opening focus belongs on the roving day.
          data-focus-trap-skip-initial="true"
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <span className={styles.monthLabel} aria-live="polite">
          {label}
        </span>
        <button
          type="button"
          className={styles.navButton}
          onClick={() => goToMonth(1)}
          aria-label={messages.nextMonth}
          disabled={nextDisabled}
          aria-disabled={nextDisabled || undefined}
          data-focus-trap-skip-initial="true"
        >
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>

      <div
        ref={gridRef}
        role="grid"
        tabIndex={-1}
        aria-label={label}
        aria-multiselectable="true"
        className={styles.monthGrid}
        onKeyDown={handleKeyDown}
        onMouseLeave={() => setHoveredDate(null)}
      >
        <div role="row" className={styles.weekdays}>
          {weekdays.map((weekday) => (
            <span
              key={weekday.long}
              role="columnheader"
              aria-label={weekday.long}
              className={styles.weekday}
            >
              {weekday.short}
            </span>
          ))}
        </div>

        {weeks.map((week) => (
          <div role="row" key={week[0]} className={styles.week}>
            {week.map((iso) => {
              const inMonth = monthOfIso(iso).month === visibleMonth.month;
              const selected = selLo !== null && selHi !== null && iso >= selLo && iso <= selHi;
              const inHighlight = hlLo !== null && hlHi !== null && iso >= hlLo && iso <= hlHi;
              const isStart = inHighlight && iso === hlLo;
              const isEnd = inHighlight && iso === hlHi;
              const isMid = inHighlight && !isStart && !isEnd;
              const disabled = isDisabled(iso);
              const isToday = iso === today;
              const dayNumber = parseIsoDate(iso)?.day ?? 0;

              return (
                <button
                  key={iso}
                  type="button"
                  role="gridcell"
                  data-date={iso}
                  aria-selected={selected}
                  aria-disabled={disabled || undefined}
                  aria-current={isToday ? "date" : undefined}
                  tabIndex={iso === focusedDate ? 0 : -1}
                  className={cn(
                    styles.day,
                    !inMonth && styles.dayOutside,
                    isMid && styles.inRange,
                    isStart && styles.rangeStart,
                    isEnd && styles.rangeEnd,
                    disabled && styles.dayDisabled,
                    isToday && styles.dayToday
                  )}
                  onClick={() => selectDay(iso)}
                  onMouseEnter={() => setHoveredDate(iso)}
                >
                  {dayNumber}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
});

/** Normalise two optional ISO endpoints into an ordered `{ lo, hi }`, or `null`. */
function normaliseRange(
  startIso: string | null,
  endIso: string | null
): { lo: string; hi: string } | null {
  if (startIso && endIso) {
    return startIso <= endIso ? { lo: startIso, hi: endIso } : { lo: endIso, hi: startIso };
  }
  if (startIso) return { lo: startIso, hi: startIso };
  return null;
}

DateRange.displayName = "DateRange";
