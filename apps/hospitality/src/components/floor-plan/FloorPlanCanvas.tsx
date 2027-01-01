import { useState, useRef, useEffect, useCallback, useId, useLayoutEffect, useMemo } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { Stage, Layer } from "react-konva";
import { useTranslation } from "react-i18next";
import { Text } from "@mattbutlerengineering/rialto";
import type { KonvaEventObject } from "konva/lib/Node";
import type { Table, FloorPlan, PresenceMarker, WallLayout } from "@mbe/types";
import { TableShape } from "./TableShape";
import { WallShape } from "./WallShape.js";
import { PlanFloor } from "./PlanFloor.js";
import { SectionZone, type SectionZoneData } from "./SectionZone.js";
import { useSectionLabelTheme } from "./section-label-theme.js";
import { useFloorTextures } from "../../hooks/useFloorTextures.js";
import { TableSelectionOverlay, type FloorPlanTableSuggestion } from "./TableSelectionOverlay.js";
import { PresenceOverlay } from "./PresenceOverlay.js";
import {
  CANVAS_WIDTH,
  CANVAS_HEIGHT,
  GRID_SIZE,
  SEAT_GAP,
  SHAPE_DEFAULTS,
  seatSize,
  snapToGrid,
  type Point,
  type WallEnd,
} from "./floor-plan-geometry.js";
import { tableBounds } from "./room-geometry.js";
import { floorPlanGridStyle } from "./floor-plan-grid.js";
import type { TableDisplayStatus } from "./table-status.js";
import type { GuestSignalBadge } from "../timeline/guest-signal-badge.js";
import { GUEST_GLYPH_KEYS, GUEST_STATUS_LABEL_KEY } from "./table-status-glyph.js";
import { TableStatusLegend } from "./TableStatusLegend.js";
import { FloorPlanGhostLayer } from "./proposal/FloorPlanGhostLayer.js";
import type { TableGhost } from "./proposal/proposal-ghosts.js";
import styles from "./FloorPlanCanvas.module.css";

const ARROW_DELTAS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowUp: [0, -GRID_SIZE],
  ArrowDown: [0, GRID_SIZE],
  ArrowLeft: [-GRID_SIZE, 0],
  ArrowRight: [GRID_SIZE, 0],
};

/**
 * Below half scale (a phone fitting the plan to ~40%) the fixed-size name
 * overlay covers tables, and the page title already names the plan (#10037).
 */
const NAME_OVERLAY_MIN_SCALE = 0.5;
/** The name overlay's inset from the canvas corner (`--rialto-space-xs`). */
const NAME_OVERLAY_INSET = 8;
/** The widest classic scrollbar (Windows). */
const MAX_SCROLLBAR_WIDTH = 17;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/**
 * A late party's table reads as held through the ETA: `reserved-soon`, the floor's existing "a
 * party is expected here" treatment. Statuses that already say more (seated, needs bussing) win.
 */
function withHeldTables(
  statuses: ReadonlyMap<string, TableDisplayStatus> | undefined,
  badges: ReadonlyMap<string, GuestSignalBadge> | undefined
): ReadonlyMap<string, TableDisplayStatus> | undefined {
  if (!badges || badges.size === 0) return statuses;
  const next = new Map(statuses);
  for (const [tableId, badge] of badges) {
    const current = next.get(tableId);
    if (badge.held && (current === undefined || current === "available")) {
      next.set(tableId, "reserved-soon");
    }
  }
  return next;
}

export interface FloorPlanCanvasProps {
  floorPlan: FloorPlan;
  tables: Table[];
  onTableMove: (tableId: string, x: number, y: number) => void;
  onTableSelect: (tableId: string | null) => void;
  selectedTableId: string | null;
  /**
   * Tables marked as picked, for a caller that picks several. Pass `selectedTableId={null}` with
   * it, so that tapping a picked table reports its id rather than null.
   */
  selectedTableIds?: ReadonlySet<string>;
  readOnly?: boolean;
  /** A guest choosing a table: no staff chrome, and only "available" or "not available" (#15294). */
  guestView?: boolean;
  /**
   * Live per-table status, keyed by table id (see `useTableStatuses`).
   * Omitted in editor-only usage — tables then render `TableShape`'s
   * own "available" default with no regression.
   */
  tableStatuses?: ReadonlyMap<string, TableDisplayStatus>;
  /**
   * True when the SSE connection is down (see `useSSEStatus().isConnected`
   * in the caller). The canvas keeps rendering the last-known
   * `tableStatuses` — nothing is cleared — but shows a staleness
   * indicator so staff know colors may be out of date. Omitted in
   * editor-only usage — no indicator renders, matching the `tableStatuses`
   * no-regression contract above.
   */
  isStale?: boolean;
  /**
   * "+15 · ETA 7:45" badges by table id (On My Way). A badged table whose ETA has not passed reads
   * as held — the `reserved-soon` treatment — unless it is already seated or being bussed. Omitted
   * in editor-only usage — no badge, statuses untouched.
   */
  guestSignalBadges?: ReadonlyMap<string, GuestSignalBadge>;
  /**
   * Coworker presence by table id (Host Stand): a coloured ring plus initials chips on each
   * table. Omitted = nothing renders, matching the `tableStatuses` no-regression contract.
   */
  presence?: ReadonlyMap<string, readonly PresenceMarker[]>;
  /**
   * Hover, touch-down or keyboard focus on a table reports its id; leaving reports null.
   * Omitted = nothing is reported and no handlers are attached.
   */
  onTableFocus?: (tableId: string | null) => void;
  /**
   * Called when Delete/Backspace is pressed while focus is inside the
   * canvas with a table selected. Omitted = the canvas does not handle
   * delete. Keyboard handling is focus-scoped (not a window listener), so
   * dialogs rendered outside the canvas never trigger it.
   */
  onDeleteRequest?: (tableId: string) => void;
  /** Screen-reader message after a keyboard nudge ("Table 1 moved to 120, 100"). */
  onAnnounce?: (message: string) => void;
  /** Section zones to draw beneath the tables; omitted = none (plans saved before sections existed). */
  sections?: readonly SectionZoneData[];
  /** Walls and windows to draw; omitted = none (plans saved before walls existed). */
  walls?: readonly WallLayout[];
  selectedWallId?: string | null;
  onWallSelect?: (wallId: string | null) => void;
  /** Pointer drag of a selected wall's endpoint handle; omitted = walls are not draggable. */
  onWallEndpointMove?: (wallId: string, end: WallEnd, p: Point) => void;
  /** Outlines of a chat proposal's changes, drawn over the tables; omitted = none. */
  ghosts?: readonly TableGhost[];
  /**
   * Host Stand seat drag: while set, a party is being dragged and every table NOT in the set dims.
   * Omitted = nothing dims and no drop listener is attached.
   */
  dragCandidateTableIds?: ReadonlySet<string>;
  /** Pointer released during a seat drag: the table under it, or null over empty floor. */
  onTableDrop?: (tableId: string | null) => void;
  /**
   * Host Stand keyboard pick-up: the table whose button holds focus. Set while a party is picked
   * up; the canvas moves focus there when it changes.
   */
  focusTableId?: string | null;
  /**
   * Arrows, Enter and Escape on a table while a party is picked up. Omitted = those keys keep
   * their usual meaning. Tab is never handled, so focus cannot get trapped.
   */
  onCandidateKey?: (action: CandidateKeyAction) => void;
  /** Ranked suggested tables (top pick + runner-up) to highlight on the plan (#12760). */
  suggestedTables?: readonly FloorPlanTableSuggestion[];
}

export type CandidateKeyAction = "next" | "prev" | "place" | "cancel";

const CANDIDATE_KEYS: Readonly<Record<string, CandidateKeyAction>> = {
  ArrowRight: "next",
  ArrowDown: "next",
  ArrowLeft: "prev",
  ArrowUp: "prev",
  Enter: "place",
  Escape: "cancel",
};

/** Whether a name overlay of this size, in the top corner, would sit on a table or its chairs. */
function coversTable(
  size: { readonly width: number; readonly height: number },
  tables: readonly Table[],
  scale: number
): boolean {
  return tables.some(({ shapeMetadata: meta, capacity }) => {
    const defaults = SHAPE_DEFAULTS[meta?.shape ?? "rectangle"];
    const { left, top, right, bottom } = tableBounds({
      x: meta?.x ?? 100,
      y: meta?.y ?? 100,
      width: meta?.width ?? defaults.width,
      height: meta?.height ?? defaults.height,
      rotation: meta?.rotation ?? 0,
    });
    const chairs = SEAT_GAP + seatSize(capacity).height;
    return (
      (left - chairs) * scale < NAME_OVERLAY_INSET + size.width &&
      (right + chairs) * scale > NAME_OVERLAY_INSET &&
      (top - chairs) * scale < NAME_OVERLAY_INSET + size.height &&
      (bottom + chairs) * scale > NAME_OVERLAY_INSET
    );
  });
}

export function FloorPlanCanvas({
  floorPlan,
  tables,
  onTableMove,
  onTableSelect,
  selectedTableId,
  selectedTableIds,
  readOnly = false,
  tableStatuses,
  isStale = false,
  guestSignalBadges,
  presence,
  onTableFocus,
  onDeleteRequest,
  onAnnounce,
  sections = [],
  walls = [],
  selectedWallId = null,
  onWallSelect,
  onWallEndpointMove,
  ghosts = [],
  dragCandidateTableIds,
  onTableDrop,
  focusTableId,
  onCandidateKey,
  suggestedTables,
  guestView = false,
}: FloorPlanCanvasProps) {
  const { t } = useTranslation();
  const instructionsId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: CANVAS_WIDTH, height: CANVAS_HEIGHT });
  const [draggingTableId, setDraggingTableId] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const nameOverlayRef = useRef<HTMLDivElement>(null);
  const [nameOverlaySize, setNameOverlaySize] = useState({ width: 0, height: 0 });
  // The name, its language and the canvas width all change its size.
  useLayoutEffect(() => {
    const overlay = nameOverlayRef.current;
    if (!overlay) return;
    const { offsetWidth: width, offsetHeight: height } = overlay;
    setNameOverlaySize((size) =>
      size.width === width && size.height === height ? size : { width, height }
    );
  }, [floorPlan.name, floorPlan.isActive, guestView, scale, dimensions.width, t]);

  // Seat drag drop: hit-test the keyboard overlay's per-table buttons (they coincide with the
  // shapes and follow the canvas scale) against the pointer-up position.
  const onTableDropRef = useRef(onTableDrop);
  useEffect(() => {
    onTableDropRef.current = onTableDrop;
  }, [onTableDrop]);
  const dragActive = dragCandidateTableIds !== undefined;
  useEffect(() => {
    if (!dragActive) return;
    const onUp = (event: PointerEvent) => {
      const buttons = containerRef.current?.querySelectorAll<HTMLElement>("[data-table-id]") ?? [];
      let hit: string | null = null;
      for (const button of buttons) {
        const r = button.getBoundingClientRect();
        if (
          event.clientX >= r.left &&
          event.clientX <= r.right &&
          event.clientY >= r.top &&
          event.clientY <= r.bottom
        ) {
          hit = button.dataset.tableId ?? null;
          break;
        }
      }
      onTableDropRef.current?.(hit);
    };
    window.addEventListener("pointerup", onUp);
    return () => window.removeEventListener("pointerup", onUp);
  }, [dragActive]);

  // Keyboard pick-up: focus follows the host's chosen candidate table.
  useEffect(() => {
    if (!focusTableId) return;
    const buttons = containerRef.current?.querySelectorAll<HTMLElement>("[data-table-id]") ?? [];
    for (const button of buttons) {
      if (button.dataset.tableId === focusTableId) {
        button.focus();
        return;
      }
    }
  }, [focusTableId]);

  // Floor textures are loaded once for the whole canvas, not per zone, so two
  // sections sharing a material share one image and one request.
  const planMaterial = floorPlan.layoutJson.floorMaterial ?? null;
  const floorMaterials = useMemo(
    () => [
      ...(planMaterial ? [planMaterial] : []),
      ...sections.flatMap((zone) => (zone.floorMaterial ? [zone.floorMaterial] : [])),
    ],
    [planMaterial, sections]
  );
  const floorTextures = useFloorTextures(floorMaterials);
  const sectionLabelTheme = useSectionLabelTheme();
  const displayStatuses = useMemo(
    () => withHeldTables(tableStatuses, guestSignalBadges),
    [tableStatuses, guestSignalBadges]
  );
  const gridStyle = floorPlanGridStyle({ readOnly, scale });

  /**
   * The plan's own canvas. Room templates (#7256) create plans at 1200x800,
   * 1600x1000 and 2000x1200, so neither the scale nor the keyboard clamps can
   * assume the 800x600 default — a plan saved before `layoutJson` carried
   * dimensions, or one that stored a zero, still falls back to it.
   */
  const planWidth = floorPlan.layoutJson.width || CANVAS_WIDTH;
  const planHeight = floorPlan.layoutJson.height || CANVAS_HEIGHT;

  // Resize canvas to fit container
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let current = NaN;
    let previous = NaN;

    const fitTo = (width: number) => {
      if (width === current) return;
      previous = current;
      current = width;
      setDimensions({ width, height: width * (planHeight / planWidth) });
      setScale(width / planWidth);
    };
    const handleWindowResize = () => fitTo(container.getBoundingClientRect().width);
    // The chat docking beside the plan narrows the container without resizing the window.
    const handleContainerResize = () => {
      const { width } = container.getBoundingClientRect();
      // Growing straight back by a scrollbar's width: the plan's own height is adding and removing
      // that scrollbar. Stay at the narrower fit, or it would flicker forever.
      const grownBy = width - current;
      if (width === previous && grownBy > 0 && grownBy <= MAX_SCROLLBAR_WIDTH) return;
      fitTo(width);
    };

    handleWindowResize();
    window.addEventListener("resize", handleWindowResize);
    // Absent in jsdom.
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(handleContainerResize);
    observer?.observe(container);
    return () => {
      window.removeEventListener("resize", handleWindowResize);
      observer?.disconnect();
    };
  }, [planWidth, planHeight]);

  const handleDragStart = useCallback(
    (tableId: string) => {
      if (readOnly) return;
      setDraggingTableId(tableId);
    },
    [readOnly]
  );

  const handleDragEnd = useCallback(
    (tableId: string, x: number, y: number) => {
      if (readOnly) return;
      setDraggingTableId(null);

      // Snap to grid
      onTableMove(tableId, snapToGrid(x), snapToGrid(y));
    },
    [readOnly, onTableMove]
  );

  // Stable identity so TableShape's memo holds when the selection changes: the
  // current selection is read from a ref instead of closed over.
  const selectedTableIdRef = useRef(selectedTableId);
  useEffect(() => {
    selectedTableIdRef.current = selectedTableId;
  }, [selectedTableId]);
  const handleSelect = useCallback(
    (tableId: string) => {
      onTableSelect(selectedTableIdRef.current === tableId ? null : tableId);
    },
    [onTableSelect]
  );

  // Stable identity (read through a ref) so TableShape's memo holds when the caller re-renders.
  const onTableFocusRef = useRef(onTableFocus);
  useEffect(() => {
    onTableFocusRef.current = onTableFocus;
  }, [onTableFocus]);
  const handleHover = useCallback((tableId: string | null) => {
    onTableFocusRef.current?.(tableId);
  }, []);

  // Stable identity so WallShape's memo holds across canvas re-renders.
  const handleWallSelect = useCallback((id: string) => onWallSelect?.(id), [onWallSelect]);

  const handleStageClick = useCallback(
    (e: KonvaEventObject<MouseEvent | TouchEvent>) => {
      // Deselect when clicking empty area
      if (e.target === e.target.getStage()) {
        onTableSelect(null);
      }
    },
    [onTableSelect]
  );

  const handleKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      const candidateAction = onCandidateKey ? CANDIDATE_KEYS[e.key] : undefined;
      if (candidateAction) {
        e.preventDefault();
        onCandidateKey?.(candidateAction);
        return;
      }
      // Cheap guards first: read-only canvases and unselected state never act,
      // and a handler further down the tree that already consumed the key wins.
      if (readOnly || !selectedTableId || e.defaultPrevented) return;
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) {
        return;
      }
      const table = tables.find((t) => t.id === selectedTableId);
      if (!table) return;

      if ((e.key === "Delete" || e.key === "Backspace") && onDeleteRequest) {
        e.preventDefault();
        onDeleteRequest(table.id);
        return;
      }

      const delta = ARROW_DELTAS[e.key];
      if (!delta) return;
      e.preventDefault();
      const shape = table.shapeMetadata?.shape ?? "rectangle";
      // A template table carries its own footprint (a long table is 140 wide
      // where the shape default is 80); anything saved without one falls back.
      const width = table.shapeMetadata?.width ?? SHAPE_DEFAULTS[shape].width;
      const height = table.shapeMetadata?.height ?? SHAPE_DEFAULTS[shape].height;
      // x/y are the table CENTRE (TableShape offsets by half its size), so keep
      // the centre within half a shape of each edge. Only the pressed axis moves.
      const curX = table.shapeMetadata?.x ?? 100;
      const curY = table.shapeMetadata?.y ?? 100;
      const x =
        delta[0] === 0
          ? curX
          : clamp(snapToGrid(curX + delta[0]), width / 2, planWidth - width / 2);
      const y =
        delta[1] === 0
          ? curY
          : clamp(snapToGrid(curY + delta[1]), height / 2, planHeight - height / 2);
      onTableMove(table.id, x, y);
      onAnnounce?.(t("floorPlan.canvas.moved", { name: table.name, x, y }));
    },
    [
      onCandidateKey,
      readOnly,
      selectedTableId,
      tables,
      onDeleteRequest,
      onTableMove,
      onAnnounce,
      planWidth,
      planHeight,
      t,
    ]
  );

  return (
    <>
      {/* Focus-scoped keyboard handling. tabIndex -1 lets a pointer click on the
        canvas move focus here (so keys work after mouse selection) without
        adding a tab stop; Tab still reaches the per-table overlay buttons. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        ref={containerRef}
        role="group"
        aria-label={t("floorPlan.canvas.label")}
        aria-describedby={instructionsId}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        data-testid="floor-plan-canvas-wrapper"
        data-floor-plan-canvas=""
        className={styles.canvasWrapper}
        style={planMaterial ? undefined : gridStyle}
      >
        <Text id={instructionsId} className={styles.srOnly}>
          {guestView
            ? t("bookingWidget.tableChoice.mapInstructions")
            : onDeleteRequest
              ? t("floorPlan.canvas.instructionsWithDelete")
              : t("floorPlan.canvas.instructions")}
        </Text>

        {/* Floor plan name overlay */}
        {!guestView && scale >= NAME_OVERLAY_MIN_SCALE && (
          <div
            ref={nameOverlayRef}
            className={styles.nameOverlay}
            style={
              coversTable(nameOverlaySize, tables, scale)
                ? { opacity: 0, pointerEvents: "none" }
                : undefined
            }
          >
            {floorPlan.name}
            {floorPlan.isActive && (
              <Text className={styles.activeLabel}>{t("floorPlan.canvas.active")}</Text>
            )}
          </div>
        )}

        {/* Zoom indicator */}
        {!guestView && <div className={styles.zoomOverlay}>{Math.round(scale * 100)}%</div>}

        {/* Staleness indicator — connection dropped; last-known table
          statuses above are retained as-is, not cleared. */}
        {isStale && (
          <div
            className={styles.staleOverlay}
            role="status"
            data-testid="floor-plan-stale-indicator"
          >
            <Text variant="label" className={styles.staleDot} />
            <Text className={styles.staleLabel}>{t("floorPlan.canvas.stale")}</Text>
          </div>
        )}

        <Stage
          width={dimensions.width}
          height={dimensions.height}
          scaleX={scale}
          scaleY={scale}
          onClick={handleStageClick}
          onTap={handleStageClick}
        >
          <Layer
            ref={(layer) => {
              // Konva owns the <canvas>, so e2e specs can only find it by an id set here.
              layer?.getNativeCanvasElement?.().setAttribute("data-testid", "floor-plan-canvas");
            }}
          >
            <PlanFloor
              width={planWidth}
              height={planHeight}
              texture={planMaterial ? floorTextures.get(planMaterial) : undefined}
            />
            {sections.map((zone) => (
              <SectionZone
                key={zone.id}
                zone={zone}
                texture={zone.floorMaterial ? floorTextures.get(zone.floorMaterial) : undefined}
                labelTheme={sectionLabelTheme}
              />
            ))}
            {walls.map((wall) => (
              <WallShape
                key={wall.id}
                wall={wall}
                isSelected={wall.id === selectedWallId}
                onSelect={handleWallSelect}
                onEndpointDrag={readOnly ? undefined : onWallEndpointMove}
              />
            ))}
            {tables.map((table) => (
              <TableShape
                key={table.id}
                table={table}
                isSelected={
                  table.id === selectedTableId || Boolean(selectedTableIds?.has(table.id))
                }
                isDragging={table.id === draggingTableId}
                onSelect={handleSelect}
                onDragStart={handleDragStart}
                onDragEnd={handleDragEnd}
                onHover={onTableFocus ? handleHover : undefined}
                status={displayStatuses?.get(table.id)}
                dimmed={dragCandidateTableIds ? !dragCandidateTableIds.has(table.id) : false}
                stageScale={scale}
                hideCovers={guestView}
                draggable={!guestView}
              />
            ))}
          </Layer>
        </Stage>

        {/* An opaque plan floor would hide the wrapper's grid, so with one the
          grid is drawn above the canvas instead; it ignores the pointer. */}
        {planMaterial && gridStyle && <div className={styles.gridOverlay} style={gridStyle} />}

        {/* Proposed changes (read-only): never takes the pointer, never touches the draft. */}
        <FloorPlanGhostLayer
          ghosts={ghosts}
          planWidth={planWidth}
          planHeight={planHeight}
          width={dimensions.width}
          height={dimensions.height}
        />

        {/* Keyboard-only table selection — Konva's canvas isn't natively
          focusable, so this DOM overlay gives Tab/Enter access to the same
          onSelect callback the pointer handlers above already use. */}
        <TableSelectionOverlay
          tables={tables}
          scale={scale}
          selectedTableId={selectedTableId}
          selectedTableIds={selectedTableIds}
          onSelect={handleSelect}
          tableStatuses={displayStatuses}
          guestSignalBadges={guestSignalBadges}
          suggestedTables={suggestedTables}
          onTableFocus={onTableFocus}
          statusLabelKeys={guestView ? GUEST_STATUS_LABEL_KEY : undefined}
        />

        {presence && <PresenceOverlay tables={tables} scale={scale} presence={presence} />}

        {/* Empty state */}
        {tables.length === 0 && (
          <div className={styles.emptyState}>
            <div className={styles.emptyStateContent}>
              <Text className={styles.emptyStateTitle}>{t("floorPlan.canvas.emptyTitle")}</Text>
              <Text className={styles.emptyStateNote}>{t("floorPlan.canvas.emptyNote")}</Text>
            </div>
          </div>
        )}
      </div>
      <TableStatusLegend
        statuses={displayStatuses}
        keys={guestView ? GUEST_GLYPH_KEYS : undefined}
        labelKeys={guestView ? GUEST_STATUS_LABEL_KEY : undefined}
      />
    </>
  );
}
