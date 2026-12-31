import { formatHourLabel } from "../../utils/format.js";
import { useMemo, useState, useEffect, useRef, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { Opening, AutopilotMove, Reservation, Table, TableStatus } from "@mbe/types";
import { partyName } from "./autopilot-party.js";
import { GhostBlock } from "./GhostBlock.js";
import { ReservationBlock } from "./ReservationBlock";
import type { GuestSignalBadge } from "./guest-signal-badge.js";
import { TableStatusMenu } from "./TableStatusMenu.js";
import { TimelineEmptyNight, type TimelineEmptyNightProps } from "./TimelineEmptyNight.js";
import { useScrollToNow } from "./useScrollToNow.js";
import { useTimelineKeyboard } from "../../hooks/useTimelineKeyboard.js";
import { useGridFocus } from "./useGridFocus.js";
import {
  computeReservationLayout,
  serviceDayMinute,
  type ReservationLayoutResult,
} from "./reservationLayout.js";
import { sortTimelineTables } from "./sortTimelineTables.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { addDays, venueDate } from "../../utils/service-day.js";
import styles from "./TimelineGrid.module.css";

const HOUR_WIDTH = 120;
const ROW_HEIGHT = 60;
// The header is the hour band plus a strip of its own for the now chip (#10086): the chip is
// opaque, so anywhere else it covers an hour heading or a first-row guest name.
const HOUR_BAND_HEIGHT = 40;
const NOW_STRIP_HEIGHT = 28;
const HEADER_HEIGHT = HOUR_BAND_HEIGHT + NOW_STRIP_HEIGHT;
const GRID_FRAME_STYLE = {
  "--timeline-now-strip-height": `${NOW_STRIP_HEIGHT}px`,
} as React.CSSProperties;
const TABLE_COLUMN_WIDTH = 120;
const MOBILE_BREAKPOINT = 768;
const MOBILE_HOUR_WIDTH = 60;
const MOBILE_TABLE_COLUMN_WIDTH = 80;

export interface TimelineGridProps {
  tables: Table[];
  reservations: Reservation[];
  date: string;
  startHour?: number;
  endHour?: number;
  onReservationClick?: (reservation: Reservation) => void;
  selectedReservationId?: string | null;
  onTableStatusChange?: (tableId: string, status: TableStatus) => void;
  /** Parties on their (OCCUPIED) table right now — the block's success LED (ux.md Screen 2). */
  seatedIds?: ReadonlySet<string>;
  /** "+15 · ETA 7:45" badges by reservation id (On My Way); absent = none. */
  guestSignalBadges?: ReadonlyMap<string, GuestSignalBadge>;
  /** Height, as a CSS length, of a sheet covering the grid's bottom edge (ux.md Screen 4). */
  bottomInset?: string;
  /** The quiet night over the hour columns (ux.md Screen 7); null or absent renders nothing. */
  emptyNight?: TimelineEmptyNightProps | null;
  /** The table whose status change is in flight — its trigger is disabled and gold. */
  pendingTableId?: string | null;
  /** Autopilot's suggested moves, drawn as ghost blocks at their target table. Never bookings. */
  openings?: readonly Opening[];
  ghosts?: readonly AutopilotMove[];
}

/**
 * Hosts the scroll-to-now effect in a leaf: `useMotionPreset` subscribes to rialto's device
 * store, whose first subscription re-syncs the caller once, and the grid's own render count is
 * what #4967's style-identity test measures.
 */
function NowLineScroller({
  scrollRef,
  currentTimeOffset,
  tableColumnWidth,
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  currentTimeOffset: number | null;
  tableColumnWidth: number;
}) {
  useScrollToNow(scrollRef, currentTimeOffset, tableColumnWidth);
  return null;
}

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`).matches
      : false
  );

  useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mql.addEventListener("change", handler);
    return () => mql.removeEventListener("change", handler);
  }, []);

  return isMobile;
}

/** Every table a booking takes: its own, and the ones joined to it. */
function tableIdsOf(reservation: Reservation): ReadonlySet<string> {
  return new Set([reservation.tableId, ...(reservation.combinedTableIds ?? [])]);
}

export function TimelineGrid({
  tables,
  reservations,
  date,
  startHour = 11,
  endHour = 23,
  onReservationClick,
  selectedReservationId,
  onTableStatusChange,
  seatedIds,
  guestSignalBadges,
  bottomInset,
  emptyNight,
  pendingTableId,
  openings,
  ghosts,
}: TimelineGridProps) {
  const fmt = useVenueFormat();
  const { t } = useTranslation();
  const timeZone = fmt.timeZone;
  const isMobile = useIsMobile();
  const capacityLabel = (table: (typeof tables)[number]) =>
    t("timeline.grid.capacity", { min: table.minCovers, max: table.maxCovers ?? table.capacity });
  const scrollRef = useRef<HTMLDivElement>(null);
  const hourWidth = isMobile ? MOBILE_HOUR_WIDTH : HOUR_WIDTH;
  const tableColumnWidth = isMobile ? MOBILE_TABLE_COLUMN_WIDTH : TABLE_COLUMN_WIDTH;

  const sortedTables = useMemo(
    () => sortTimelineTables(tables, reservations),
    [tables, reservations]
  );

  // A party on joined tables shows on each of them, but counts once: on its own table, or on the
  // first of its tables that is shown.
  const homeTableIds = useMemo(() => {
    const home = new Map<string, string>();
    for (const reservation of reservations) {
      const shown = sortedTables.filter((table) => tableIdsOf(reservation).has(table.id));
      const table = shown.find(({ id }) => id === reservation.tableId) ?? shown[0];
      if (table) home.set(reservation.id, table.id);
    }
    return home;
  }, [sortedTables, reservations]);

  const keyboardEntries = useMemo(() => {
    const arr: { reservationId: string; tableIndex: number }[] = [];
    sortedTables.forEach((table, tableIndex) => {
      reservations
        .filter((r) => homeTableIds.get(r.id) === table.id)
        .forEach((reservation) => {
          arr.push({ reservationId: reservation.id, tableIndex });
        });
    });
    return arr;
  }, [sortedTables, reservations, homeTableIds]);

  const openReservation = (id: string) => {
    const res = reservations.find((r) => r.id === id);
    if (res) onReservationClick?.(res);
  };
  const { focusedId: focusedReservationId, handleKeyDown } = useTimelineKeyboard({
    entries: keyboardEntries,
    onActivate: openReservation,
    onMove: openReservation,
    selectedId: selectedReservationId,
  });

  // The first column moves back to the day's earliest booking, as the last one follows the latest.
  const firstHour = useMemo(() => {
    const starts = reservations.map(
      (reservation) => serviceDayMinute(new Date(reservation.startTime), date, timeZone) / 60
    );
    return Math.max(0, Math.floor(Math.min(startHour, ...starts)));
  }, [reservations, date, timeZone, startHour]);

  // Hour columns grow past 24 (25 = 1 AM next morning) to cover the latest block on the service day.
  const lastHour = useMemo(() => {
    let latestEndMinute = 0;
    for (const reservation of reservations) {
      const end = serviceDayMinute(new Date(reservation.endTime), date, timeZone);
      if (end > latestEndMinute) latestEndMinute = end;
    }
    return Math.max(endHour, Math.ceil(latestEndMinute / 60) - 1);
  }, [reservations, date, timeZone, endHour]);

  const hours = useMemo(() => {
    const result = [];
    for (let h = firstHour; h <= lastHour; h++) {
      result.push(h);
    }
    return result;
  }, [firstHour, lastHour]);

  const gridFocus = useGridFocus({ rowCount: sortedTables.length, colCount: hours.length });

  const handleGridKeyDown = (e: React.KeyboardEvent) => {
    handleKeyDown(e);
    gridFocus.handleKeyDown(e);
  };

  const formatHour = (hour: number) => formatHourLabel(hour, fmt.locale, isMobile);

  const reservationsByTable = useMemo(() => {
    const map = new Map<string, Reservation[]>();
    for (const reservation of reservations) {
      for (const tableId of tableIdsOf(reservation)) {
        const existing = map.get(tableId);
        if (existing) {
          existing.push(reservation);
        } else {
          map.set(tableId, [reservation]);
        }
      }
    }
    return map;
  }, [reservations]);

  const reservationStyleById = useMemo(() => {
    const map = new Map<string, ReservationLayoutResult>();
    for (const reservation of reservations) {
      map.set(
        reservation.id,
        computeReservationLayout(reservation.startTime, reservation.endTime, {
          startHour: firstHour,
          hourWidth,
          isMobile,
          serviceDate: date,
          timeZone,
        })
      );
    }
    return map;
  }, [reservations, firstHour, hourWidth, isMobile, date, timeZone]);

  const [currentTime, setCurrentTime] = useState(() => new Date());
  const lastMinuteRef = useRef(currentTime.getMinutes());

  useEffect(() => {
    const interval = setInterval(() => {
      const now = new Date();
      if (now.getMinutes() !== lastMinuteRef.current) {
        lastMinuteRef.current = now.getMinutes();
        setCurrentTime(now);
      }
    }, 10000);
    return () => clearInterval(interval);
  }, []);

  // The grid is the venue's night: today and the now-line are read on the venue clock, the same
  // clock the blocks and labels use. (The UTC-keyed toDateString emptied the grid at 17:00 Pacific.)
  // The service day outlives venue midnight: while this grid's date is the venue's previous
  // calendar day, `now` sits on the service-day axis at 1440+ and the line is drawn only if the
  // grid actually has columns that far out (it is null again once the morning passes them).
  const nowDay = venueDate(currentTime, timeZone);
  const onServiceDay = date === nowDay || addDays(date, 1) === nowDay;
  const currentTimeOffset = useMemo(() => {
    if (!onServiceDay) return null;
    const minutes = serviceDayMinute(currentTime, date, timeZone);
    const offset = minutes - firstHour * 60;
    // The last hour column is drawn (h:00–h:59), so the line runs through it too.
    if (offset < 0 || offset >= hours.length * 60) return null;
    return (offset / 60) * hourWidth;
  }, [onServiceDay, date, firstHour, hours.length, currentTime, hourWidth, timeZone]);

  const totalWidth = tableColumnWidth + hours.length * hourWidth;
  const totalHeight = HEADER_HEIGHT + sortedTables.length * ROW_HEIGHT;

  const showMobileView = isMobile && sortedTables.length > 0;

  return (
    <div className={styles.gridFrame} style={GRID_FRAME_STYLE}>
      <NowLineScroller
        scrollRef={scrollRef}
        currentTimeOffset={currentTimeOffset}
        tableColumnWidth={tableColumnWidth}
      />
      <div
        ref={scrollRef}
        data-testid="timeline-grid"
        className={`${styles.gridWrapper} ${showMobileView ? styles.gridWrapperMobile : ""}`}
        role="grid"
        aria-label={t("timeline.grid.label")}
        tabIndex={0}
        onKeyDown={handleGridKeyDown}
        style={bottomInset ? { scrollPaddingBlockEnd: bottomInset } : undefined}
      >
        <div className={styles.gridCanvas} style={{ width: totalWidth, height: totalHeight }}>
          <div className={styles.headerRow} role="row" style={{ height: HEADER_HEIGHT }}>
            <div
              className={styles.tableColumnHeader}
              role="columnheader"
              style={{ width: tableColumnWidth, minWidth: tableColumnWidth }}
            >
              {t("timeline.grid.tables")}
            </div>
            {hours.map((hour) => (
              <div
                key={hour}
                className={styles.hourHeader}
                role="columnheader"
                style={{ width: hourWidth, minWidth: hourWidth }}
              >
                {formatHour(hour)}
              </div>
            ))}
          </div>

          {sortedTables.map((table, rowIndex) => (
            <div
              key={table.id}
              data-testid={`table-row-${table.id}`}
              className={styles.tableRow}
              role="row"
              aria-label={t("timeline.grid.rowLabel", { name: table.name })}
              style={{ height: ROW_HEIGHT }}
            >
              <div
                className={styles.tableNameCell}
                role="rowheader"
                style={{ width: tableColumnWidth, minWidth: tableColumnWidth }}
              >
                <div className={styles.tableMeta}>
                  <div className={styles.tableNameLine}>
                    <div className={styles.tableName}>{table.tableNumber || table.name}</div>
                    {isMobile ? null : (
                      <div
                        className={styles.tableCapacity}
                        data-truncate
                        title={capacityLabel(table)}
                      >
                        {capacityLabel(table)}
                      </div>
                    )}
                  </div>
                  <TableStatusMenu
                    tableId={table.id}
                    tableName={table.name}
                    status={table.status}
                    pending={pendingTableId === table.id}
                    side={
                      rowIndex === sortedTables.length - 1 && sortedTables.length > 1
                        ? "top"
                        : "bottom"
                    }
                    onChange={(next) => onTableStatusChange?.(table.id, next)}
                  />
                </div>
              </div>

              <div className={styles.reservationArea} role="gridcell">
                <div className={styles.hourGrid}>
                  {hours.map((hour, colIndex) => {
                    const isActiveCell =
                      gridFocus.active.row === rowIndex && gridFocus.active.col === colIndex;
                    return (
                      <div
                        key={hour}
                        data-testid={`grid-cell-${rowIndex}-${colIndex}`}
                        className={`${styles.hourGridLine} ${
                          isActiveCell ? styles.hourGridLineActive : ""
                        }`}
                        style={{ width: hourWidth }}
                      />
                    );
                  })}
                </div>

                {(reservationsByTable.get(table.id) ?? []).map((reservation) => {
                  // Invariant: reservationStyleById is built from the same `reservations`
                  // array reservationsByTable groups from, so every reservation reachable
                  // here always has an entry.
                  const blockStyle = reservationStyleById.get(reservation.id)!;
                  const isRepeat = homeTableIds.get(reservation.id) !== table.id;
                  const isFocused = focusedReservationId === reservation.id;
                  return (
                    <ReservationBlock
                      key={reservation.id}
                      reservation={reservation}
                      style={blockStyle}
                      isSelected={reservation.id === selectedReservationId}
                      isFocused={isFocused}
                      isRepeat={isRepeat}
                      isSeated={seatedIds?.has(reservation.id) ?? false}
                      guestSignalBadge={
                        isRepeat ? undefined : guestSignalBadges?.get(reservation.id)
                      }
                      onClick={onReservationClick}
                    />
                  );
                })}

                {openings
                  ?.filter((o) => o.tableId === table.id)
                  .map((o) => (
                    <div
                      className={styles.opening}
                      key={o.time}
                      title={
                        o.experience.name +
                        " · " +
                        fmt.formatTime(o.time) +
                        " – " +
                        fmt.formatTime(o.end)
                      }
                      style={computeReservationLayout(o.time, o.end, {
                        startHour: firstHour,
                        hourWidth,
                        isMobile,
                        serviceDate: date,
                        timeZone,
                      })}
                    >
                      {o.experience.name}
                    </div>
                  ))}
                {(ghosts ?? [])
                  .filter((ghost) => ghost.toTableId === table.id)
                  .map((ghost) => (
                    <GhostBlock
                      key={ghost.id}
                      party={partyName(t, ghost.partyLabel, ghost.partySize)}
                      style={computeReservationLayout(ghost.startTime, ghost.endTime, {
                        startHour: firstHour,
                        hourWidth,
                        isMobile,
                        serviceDate: date,
                        timeZone,
                      })}
                    />
                  ))}
              </div>
            </div>
          ))}

          {currentTimeOffset !== null && (
            <div
              data-testid="now-line"
              className={styles.currentTimeIndicator}
              style={
                {
                  left: tableColumnWidth + currentTimeOffset,
                  "--timeline-header-height": `${HEADER_HEIGHT}px`,
                } as React.CSSProperties
              }
            >
              <div className={styles.currentTimeDot} />
              <div className={styles.currentTimeLabel} aria-hidden="true">
                {fmt.formatTime(currentTime.toISOString())}
              </div>
            </div>
          )}
        </div>

        {showMobileView && keyboardEntries.length > 0 && (
          <div className={styles.mobileNavHint} aria-live="polite">
            {t("timeline.grid.navHint")}
          </div>
        )}
      </div>

      {/* Outside role="grid" (its children must be rows) and outside the scroller, so it never
          scrolls away with the now-line; the two custom properties place it over the hour columns. */}
      {emptyNight && (
        <div
          className={styles.emptyNightAnchor}
          style={
            {
              "--timeline-header-height": `${HEADER_HEIGHT}px`,
              "--timeline-table-column-width": `${tableColumnWidth}px`,
            } as React.CSSProperties
          }
        >
          <TimelineEmptyNight {...emptyNight} />
        </div>
      )}
    </div>
  );
}
