import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { addDays } from "@mbe/availability";
import type { AvailabilityDaySummary } from "@mbe/types";
import { useVenueFormat, type VenueFormat } from "../../hooks/useVenueFormat.js";
import { useViewport } from "../../hooks/useViewport.js";
import { shiftAnchor, visibleDates, type CalendarView } from "./calendar-dates.js";
import { columnDates } from "./selection.js";
import { useDateSelection, type DateGestureHandlers } from "./useDateSelection.js";
import {
  dayDifferences,
  monthLegend,
  presentDay,
  toDifference,
  type DayDifference,
  type MonthLegend,
} from "./day-summary.js";
import { filterDaySummary, type ServiceFilter } from "./service-filter.js";
import { LoadingScope } from "./LoadingScope.js";
import { useHolidayNames } from "./use-holidays.js";
import { periodLabel } from "./period.js";
import { AvailabilityAgenda } from "./AvailabilityAgenda.js";
import styles from "./AvailabilityCalendar.module.css";

export interface AvailabilityCalendarProps {
  readonly view: CalendarView;
  /** The day that holds the single tab stop; the visible range follows it. */
  readonly anchor: string;
  /** Today on the venue clock (`YYYY-MM-DD`). */
  readonly today: string;
  readonly days: readonly AvailabilityDaySummary[] | undefined;
  readonly isLoading: boolean;
  /** The read failed (the page says so): a day with no summary is not still on its way. */
  readonly loadFailed?: boolean;
  /** The day whose drawer is open. */
  readonly selectedDate?: string | null;
  /** The days whose drawer draft holds unsaved edits (one, or every picked date); each shows a dot. */
  readonly draftDates?: readonly string[];
  /** The dates picked for a bulk edit (ux.md F-MS), in date order. */
  readonly selection: readonly string[];
  readonly onSelectionChange: (dates: string[]) => void;
  readonly onOpenDay: (date: string) => void;
  readonly onAnchorChange: (date: string) => void;
  /** A range drag is under way or over (see `useDateSelection`). */
  readonly onDragChange?: (dragging: boolean) => void;
  /** Select days is on: a tap picks a day rather than opening it. */
  readonly selecting?: boolean;
  /** The one service every day reads for (the Services filter); `null`/absent shows all. */
  readonly serviceFilter?: ServiceFilter | null;
  /** Section names by id, so a section closure reads "Bar closed" (ADR-032). */
  readonly sectionNames?: ReadonlyMap<string, string>;
  /** The regular schedule's id: a month cell differs from the regular week when its day does not use it. */
  readonly regularScheduleId?: string | null;
  /** Service names by id, so a closure that closed a service for good still names it ("Lunch closed"). */
  readonly serviceNames?: ReadonlyMap<string, string>;
}

interface CellProps {
  readonly date: string;
  readonly summary: AvailabilityDaySummary | undefined;
  readonly isLoading: boolean;
  readonly loadFailed: boolean;
  readonly detailed: boolean;
  readonly isToday: boolean;
  readonly isSelected: boolean;
  readonly isDraft: boolean;
  readonly isPicked: boolean;
  readonly isTabStop: boolean;
  /** What a day without its summary shows: a Skeleton inside the grid's one loading group. */
  readonly placeholder: ReactNode;
  readonly isMuted: boolean;
  /** Month view's one chip: how this date differs from the regular week; `null` when it does not. */
  readonly difference: DayDifference | null;
  /** The holiday this date falls on ("Thanksgiving"), shown beside the day number. */
  readonly holiday: string | null;
  readonly format: VenueFormat;
  readonly serviceFilter: ServiceFilter | null;
  readonly sectionNames?: ReadonlyMap<string, string>;
  readonly handlers: DateGestureHandlers;
  readonly onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, date: string) => void;
}

function Cell(props: CellProps) {
  const { date, summary, isLoading, detailed, isToday, isSelected, isPicked, isTabStop } = props;
  const { isMuted, handlers, isDraft, holiday, difference, placeholder } = props;
  const { t } = useTranslation();
  const { format, serviceFilter, sectionNames } = props;

  // A selection change re-renders every cell; the description only depends on the summary, so
  // it is computed again only when one of these inputs changes.
  const view = useMemo(
    () => presentDay(date, summary, detailed, t, format, serviceFilter, sectionNames),
    [date, summary, detailed, t, format, serviceFilter, sectionNames]
  );

  // A month cell shows its date, holiday and chip; the name starts with exactly that text, then
  // the full description (WCAG 2.5.3: the name contains the visible label, in order).
  const chipText = difference
    ? `${difference.chip}${difference.more > 0 ? ` +${difference.more}` : ""}`
    : null;
  // A weekday the regular week is closed on is no difference, yet a closed day must not read like
  // an open one: plain muted text rather than a chip.
  const closedText =
    !detailed &&
    view.tone === "closed" &&
    difference?.chip !== t("availability.calendar.dayLabel.closed")
      ? view.label
      : null;
  const visibleText =
    detailed || (!holiday && !chipText && !closedText)
      ? null
      : [format.formatCalendarDate(date, { day: "numeric" }), holiday, closedText, chipText]
          .filter(Boolean)
          .join(" ");

  const className = [
    styles.cell,
    isMuted ? styles.muted : "",
    isSelected ? styles.selected : "",
    isPicked ? styles.picked : "",
    detailed ? styles.detailed : "",
    view.tone ? styles[view.tone] : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div role="gridcell" aria-selected={isPicked} className={styles.dayCell}>
      <button
        type="button"
        className={className}
        data-date={date}
        data-testid={`availability-day-${date}`}
        tabIndex={isTabStop ? 0 : -1}
        aria-current={isToday ? "date" : undefined}
        aria-label={[
          ...(visibleText ? [visibleText] : []),
          // A week cell shows "26 Thanksgiving" then its details, so its name carries the
          // holiday right after the date, before the details (WCAG 2.5.3), not at the end.
          holiday && !visibleText
            ? t("availability.calendar.cellName", {
                date: `${view.fullDate} ${holiday}`,
                details: view.accessibleDetails,
              })
            : view.accessibleName,
          ...(isDraft ? [t("availability.calendar.draftName")] : []),
        ].join(", ")}
        {...handlers}
        onKeyDown={(event) => props.onKeyDown(event, date)}
        // Firefox clicks a button on Space keyup; Space toggles selection, so it must not open the day.
        onKeyUp={(event) => {
          if (event.key === " ") event.preventDefault();
        }}
      >
        {isDraft && (
          <span
            className={styles.draftDot}
            data-draft-dot
            data-testid="availability-draft-dot"
            aria-hidden="true"
          />
        )}
        <span className={styles.dayNumber} aria-hidden="true">
          <span className={styles.number}>
            {format.formatCalendarDate(date, { day: "numeric" })}
          </span>
          {holiday && <span className={styles.holiday}> {holiday}</span>}
        </span>{" "}
        {isLoading || !summary ? (
          !props.loadFailed && placeholder
        ) : (
          <span className={styles.details} aria-hidden="true">
            {detailed ? (
              <>
                <span className={styles.label}>{view.label} </span>
                {view.bands.map((b) => (
                  <span key={b.key} className={styles.band}>
                    {b.text}{" "}
                  </span>
                ))}
                {view.services.map((s) => (
                  <span key={s.key} className={styles.service}>
                    {s.text}{" "}
                  </span>
                ))}
                {view.onlineOff && (
                  <span className={styles.meta}>{t("availability.calendar.onlineOff")}</span>
                )}
              </>
            ) : (
              <>
                {closedText && <span className={styles.closedText}>{closedText} </span>}
                {difference && (
                  <span className={styles.chip}>
                    {difference.chip}
                    {difference.more > 0 && ` +${difference.more}`}
                  </span>
                )}
              </>
            )}
          </span>
        )}
      </button>
    </div>
  );
}

/** Where an arrow, Home/End or page key sends the anchor, or null for any other key. */
function targetFor(key: string, date: string): string | null {
  switch (key) {
    case "ArrowLeft":
      return addDays(date, -1);
    case "ArrowRight":
      return addDays(date, 1);
    case "ArrowUp":
      return addDays(date, -7);
    case "ArrowDown":
      return addDays(date, 7);
    case "Home":
      return visibleDates("week", date)[0] ?? null;
    case "End":
      return visibleDates("week", date)[6] ?? null;
    case "PageUp":
      return shiftAnchor("month", date, -1);
    case "PageDown":
      return shiftAnchor("month", date, 1);
    default:
      return null;
  }
}

/**
 * App-local month and week grid (architecture § Components: rialto `Calendar` has no
 * per-day content). Read-only: a cell opens the day drawer. `role="grid"` with a roving
 * tabindex, so the whole grid is one Tab stop.
 */
export function AvailabilityCalendar(props: AvailabilityCalendarProps) {
  const { view, anchor, today, days, isLoading, selectedDate, draftDates } = props;
  const { selection, onAnchorChange, loadFailed = false, serviceFilter = null } = props;
  const { sectionNames, serviceNames, regularScheduleId = null } = props;
  const { t } = useTranslation();
  const format = useVenueFormat();
  const gridRef = useRef<HTMLDivElement>(null);
  const focusRequested = useRef(false);
  // The header row is one Tab stop of its own, so the grid's arrows keep their meaning.
  const [headerStop, setHeaderStop] = useState(0);

  const dates = useMemo(() => visibleDates(view, anchor), [view, anchor]);
  const holidays = useHolidayNames(dates);
  const byDate = useMemo(() => new Map((days ?? []).map((d) => [d.serviceDate, d])), [days]);
  const anchorMonth = anchor.slice(0, 7);
  const tabStop = dates.includes(anchor) ? anchor : dates[0];

  // After a key moves the anchor, focus follows once its cell has rendered. No state is set here.
  useEffect(() => {
    if (!focusRequested.current) return;
    focusRequested.current = false;
    gridRef.current?.querySelector<HTMLElement>(`[data-date="${anchor}"]`)?.focus();
  }, [anchor, view]);

  const isMobile = useViewport() !== "desktop";
  // Month grid only (the phone agenda and the week view keep their rows): what each in-month date
  // changes about the regular week, and the legend over them. Nothing until the days are read.
  const showQuiet = view === "month" && !isMobile;
  const differences = useMemo(
    () =>
      new Map(
        showQuiet
          ? (days ?? []).map((d) => [
              d.serviceDate,
              serviceFilter === null
                ? dayDifferences(d, regularScheduleId, sectionNames, t, serviceNames)
                : dayDifferences(
                    filterDaySummary(d, serviceFilter.id),
                    regularScheduleId,
                    sectionNames,
                    t,
                    serviceNames
                  ),
            ])
          : []
      ),
    [showQuiet, days, serviceFilter, regularScheduleId, sectionNames, serviceNames, t]
  );
  // No legend until the regular schedule is known: before that every day looks like the regular week.
  const legend = useMemo<MonthLegend | null>(
    () =>
      showQuiet && days !== undefined && !isLoading && regularScheduleId !== null
        ? monthLegend(
            dates
              .filter((d) => d.startsWith(anchorMonth))
              .map((date) => ({ date, differences: differences.get(date) ?? [] })),
            t,
            format
          )
        : null,
    [showQuiet, days, isLoading, regularScheduleId, dates, anchorMonth, differences, t, format]
  );
  const { handlersFor, extendSelection, toggleSelected, pivot } = useDateSelection(props);
  const picked = useMemo(() => new Set(selection), [selection]);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, date: string) => {
    // Enter opens the day; Space toggles it in the selection (ux.md S2).
    if (event.key === " ") {
      event.preventDefault();
      toggleSelected(date);
      return;
    }
    const next = targetFor(event.key, date);
    if (!next) return;
    event.preventDefault();
    // Shift+Arrow is the keyboard twin of Shift-click: grow the range from where it started.
    focusRequested.current = true;
    onAnchorChange(next);
    // After the anchor moves, so a notice the extension raises is not cleared by that move.
    if (event.shiftKey && event.key.startsWith("Arrow"))
      extendSelection(pivot.current ?? date, next);
  };

  const handleHeaderKeyDown = (event: KeyboardEvent<HTMLButtonElement>, column: number) => {
    const moves: Record<string, number> = {
      ArrowLeft: (column + 6) % 7,
      ArrowRight: (column + 1) % 7,
      Home: 0,
      End: 6,
    };
    const next = moves[event.key];
    if (next !== undefined) {
      event.preventDefault();
      setHeaderStop(next);
      gridRef.current?.querySelector<HTMLElement>(`[data-column="${next}"]`)?.focus();
      return;
    }
    if (event.key === "ArrowDown") {
      const first = dates[column];
      if (!first) return;
      event.preventDefault();
      focusRequested.current = true;
      onAnchorChange(first);
      // Already the anchor: no render is coming to carry the focus over.
      if (first === anchor) {
        focusRequested.current = false;
        gridRef.current?.querySelector<HTMLElement>(`[data-date="${first}"]`)?.focus();
      }
    }
  };

  const gridLabel = t("availability.calendar.labelWithPeriod", {
    label: t("availability.calendar.label"),
    period: periodLabel(view, anchor, t, format),
  });
  const weeks = Array.from({ length: Math.ceil(dates.length / 7) }, (_, i) =>
    dates.slice(i * 7, i * 7 + 7)
  );

  if (isMobile) {
    // Phone and tablet: a one-row-per-day list of the anchor month (a week view lists its week).
    // In the month that holds today the list starts there, so no past days sit above it.
    const inMonth = view === "month" ? dates.filter((d) => d.startsWith(anchorMonth)) : dates;
    const listed =
      view === "month" && today.startsWith(anchorMonth)
        ? inMonth.filter((d) => d >= today)
        : inMonth;
    return (
      <>
        {listed.length < inMonth.length && (
          <p className={styles.earlierHidden}>{t("availability.calendar.earlierHidden")}</p>
        )}
        <AvailabilityAgenda
          dates={listed}
          label={gridLabel}
          byDate={byDate}
          today={today}
          selectedDate={selectedDate}
          draftDates={draftDates}
          picked={picked}
          isLoading={isLoading}
          loadFailed={loadFailed}
          handlersFor={handlersFor}
          holidays={holidays}
          serviceFilter={serviceFilter}
          sectionNames={sectionNames}
          onToggle={toggleSelected}
        />
      </>
    );
  }

  const gridWith = (placeholder: ReactNode) => (
    <div ref={gridRef} className={styles.calendar} aria-label={gridLabel} role="grid">
      <div role="row" className={styles.row}>
        {(weeks[0] ?? []).map((date, column) => (
          <div key={date} role="columnheader" className={styles.columnHeader}>
            <button
              type="button"
              className={styles.columnButton}
              data-column={column}
              tabIndex={column === headerStop ? 0 : -1}
              onKeyDown={(event) => handleHeaderKeyDown(event, column)}
              aria-label={t("availability.selection.selectColumn", {
                weekday: format.formatCalendarDate(date, { weekday: "long" }),
              })}
              onClick={() => props.onSelectionChange(columnDates(dates, column, view, anchor))}
            >
              {/* The whole weekday, so the button's name contains what it shows. */}
              {format.formatCalendarDate(date, { weekday: "long" })}
            </button>
          </div>
        ))}
      </div>
      {weeks.map((week) => (
        <div key={week[0]} role="row" className={styles.row}>
          {week.map((date) => (
            <Cell
              key={date}
              date={date}
              summary={byDate.get(date)}
              isLoading={isLoading}
              loadFailed={loadFailed}
              detailed={view === "week"}
              isToday={date === today}
              isSelected={date === selectedDate}
              isDraft={draftDates?.includes(date) ?? false}
              isPicked={picked.has(date)}
              isTabStop={date === tabStop}
              placeholder={placeholder}
              isMuted={view === "month" && !date.startsWith(anchorMonth)}
              difference={toDifference(differences.get(date) ?? [])}
              holiday={holidays.get(date) ?? null}
              format={format}
              serviceFilter={serviceFilter}
              sectionNames={sectionNames}
              handlers={handlersFor(date)}
              onKeyDown={handleKeyDown}
            />
          ))}
        </div>
      ))}
    </div>
  );
  const grid = <LoadingScope pending={isLoading && !loadFailed}>{gridWith}</LoadingScope>;
  if (legend === null) return grid;
  return (
    <div className={styles.monthWithLegend}>
      <div className={styles.legend}>
        <span>{legend.heading}</span>
        {legend.items.length > 0 && (
          <ul className={styles.legendItems}>
            {legend.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        )}
      </div>
      {grid}
    </div>
  );
}
