import type React from "react";
import { memo, useRef, useEffect, useState } from "react";
import { Group, Rect } from "react-konva";
import type Konva from "konva";
import type { KonvaEventObject } from "konva/lib/Node";
import type { Table } from "@mbe/types";
import { SHAPE_DEFAULTS, fittedSeatSize, seatPlacements } from "./floor-plan-geometry.js";
import { SeatArt, TableArt } from "./FurnitureArt.js";
import { useMotionPreset } from "@mattbutlerengineering/rialto/providers";
import {
  DRAG_SHADOW_NAME,
  FURNITURE_GROUP_NAME,
  FURNITURE_PALETTE,
  TABLE_CORNER_RADIUS,
} from "./furniture-tokens.js";
import { useSectionLabelTheme } from "./section-label-theme.js";
import { TableLabel } from "./TableLabel.js";
import { TABLE_STATUS_COLOR_TOKEN, type TableDisplayStatus } from "./table-status.js";
import { glyphKeyFor } from "./table-status-glyph.js";

/* Canvas (Konva) doesn't support CSS custom properties — `fillStyle` needs a
 * literal color string, and `var(--rialto-*)` never resolves on a canvas.
 * Resolve tokens at render time from the live document instead of mirroring
 * a single palette: `getComputedStyle` picks up whichever theme is active,
 * and re-resolves whenever `data-theme` flips (see the MutationObserver in
 * TableShape below). See apps/hospitality/CLAUDE.md for the documented
 * exception this implements. */
type ColorKey = TableDisplayStatus | "inactive" | "selectedStroke";

/** rialto custom-property names backing each canvas fill/stroke. The
 * per-status keys are read from TABLE_STATUS_COLOR_TOKEN — table-status.ts's
 * source of truth — instead of being restated here. */
const COLOR_TOKENS: Record<ColorKey, string> = {
  available: TABLE_STATUS_COLOR_TOKEN.available.replace(/^var\(|\)$/g, ""),
  "reserved-soon": TABLE_STATUS_COLOR_TOKEN["reserved-soon"].replace(/^var\(|\)$/g, ""),
  seated: TABLE_STATUS_COLOR_TOKEN.seated.replace(/^var\(|\)$/g, ""),
  "needs-bussing": TABLE_STATUS_COLOR_TOKEN["needs-bussing"].replace(/^var\(|\)$/g, ""),
  inactive: "--rialto-surface-deep",
  selectedStroke: "--rialto-accent",
};

/** Fallback fills used only when a custom property hasn't resolved yet (e.g.
 * before the stylesheet paints) or `getComputedStyle` returns "" in a
 * non-browser environment. Mirrors packages/rialto/src/tokens/colors.css —
 * TableShape.test.tsx's drift-guard tests read that file directly and fail
 * if these values fall out of sync. */
const FALLBACK_COLORS: Record<"light" | "dark", Record<ColorKey, string>> = {
  light: {
    available: "#5e692e",
    "reserved-soon": "#7a2e6a",
    seated: "#a94134",
    "needs-bussing": "#7d5e1d",
    inactive: "#a8a49d",
    selectedStroke: "#b0841e",
  },
  dark: {
    available: "#9aaa4c",
    "reserved-soon": "#d58ac4",
    seated: "#e2695a",
    "needs-bussing": "#d4a030",
    inactive: "#4a4643",
    selectedStroke: "#d4a23a",
  },
};

function resolveThemeColors(): Record<ColorKey, string> {
  const theme: "light" | "dark" =
    document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  const fallback = FALLBACK_COLORS[theme];
  const computed = getComputedStyle(document.documentElement);
  const colors = {} as Record<ColorKey, string>;
  for (const key of Object.keys(COLOR_TOKENS) as ColorKey[]) {
    const value = computed.getPropertyValue(COLOR_TOKENS[key]).trim();
    colors[key] = value || fallback[key];
  }
  return colors;
}

/** How faint a table that cannot take the dragged party is drawn. */
const DIMMED_OPACITY = 0.35;

export interface TableShapeProps {
  table: Table;
  isSelected: boolean;
  isDragging: boolean;
  onSelect: (tableId: string) => void;
  onDragStart: (tableId: string) => void;
  onDragEnd: (tableId: string, x: number, y: number) => void;
  /** Hover or touch-down reports the table id; leave, touch-end or touch-cancel reports null. Omitted = not reported. */
  onHover?: (tableId: string | null) => void;
  /**
   * Live status derived from reservation/hold data (see `table-status.ts`).
   * Omitted in editor-only usage (no SSE status data available), which
   * falls back to "available" — matching the pre-live-status default.
   */
  status?: TableDisplayStatus;
  /** The stage's scale; sizes the label so it stays readable when the plan is shrunk. */
  stageScale?: number;
  /** A seat drag is under way and this table cannot take the party: drawn faint. */
  dimmed?: boolean;
  /** Leave the cover range off the label (a guest reads seats from the list). */
  hideCovers?: boolean;
  /** False keeps the table where the plan put it. */
  draggable?: boolean;
}

function TableShapeComponent({
  table,
  isSelected,
  isDragging,
  onSelect,
  onDragStart,
  onDragEnd,
  onHover,
  status,
  stageScale = 1,
  dimmed = false,
  hideCovers = false,
  draggable = true,
}: TableShapeProps) {
  const dragShadowRef = useRef<Konva.Shape>(null);
  const furnitureRef = useRef<Konva.Group>(null);
  const labelTheme = useSectionLabelTheme();
  const [themeColors, setThemeColors] = useState(resolveThemeColors);

  // Re-resolve fills whenever the active theme flips — Konva can't consume
  // var(--rialto-*) directly, so this is what keeps table fills in sync
  // with light/dark mode without a page reload.
  useEffect(() => {
    const observer = new MutationObserver(() => setThemeColors(resolveThemeColors()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);

  // Get position from shapeMetadata or default
  const x = table.shapeMetadata?.x ?? 100;
  const y = table.shapeMetadata?.y ?? 100;
  const shape = table.shapeMetadata?.shape ?? "rectangle";
  const rotation = table.shapeMetadata?.rotation ?? 0;

  // Determine the surface color. Precedence: inactive > non-available live
  // status > per-table `shapeMetadata.color` tint > available default.
  // Decision (#7264): "available" is the neutral resting state and carries no
  // operational information, so a custom tint outranks it; any other status
  // (seated, needs-bussing, reserved-soon) outranks the tint so a custom color
  // can never hide an operational state.
  const liveStatusColor = status && status !== "available" ? themeColors[status] : undefined;
  const fillColor = !table.isActive
    ? themeColors.inactive
    : liveStatusColor || table.shapeMetadata?.color || themeColors.available;

  const handleDragStart = () => {
    onDragStart(table.id);
  };

  const handleDragEnd = (e: KonvaEventObject<DragEvent>) => {
    const node = e.target;
    onDragEnd(table.id, node.x(), node.y());
  };

  const handleClick = () => {
    onSelect(table.id);
  };

  // Apply shadow when dragging. The only animated shadow on the canvas; it
  // lands instantly under reduced motion (the preset's duration is 0). Konva
  // draws shadows only on Shapes, so it is tweened on a footprint-sized shape
  // behind the furniture, not on the group (#7965).
  const { precision } = useMotionPreset();
  const dragShadowDuration = precision.duration;
  useEffect(() => {
    if (dragShadowRef.current) {
      dragShadowRef.current.to({
        shadowBlur: isDragging ? 10 : 0,
        shadowOpacity: isDragging ? 0.3 : 0,
        duration: dragShadowDuration,
      });
    }
  }, [isDragging, dragShadowDuration]);

  // Bake the furniture (chairs, table and their blurred shadows) into one bitmap.
  // Every table shares a Layer that Konva redraws whole on each drag frame, so
  // uncached that is ~300-500 shadowBlur draws at 60 tables (#7845). The label is
  // deliberately NOT in the bitmap: it has no blur, and a cached bitmap resamples
  // at non-integer stage scales, which softens text. It stays live vector nodes.
  // Runs after every render of this memoized component, which is exactly when an
  // input to the picture can have changed. A light/dark flip re-renders it through
  // `themeColors` above; SeatArt and TableArt read the theme with
  // useSyncExternalStore at render, straight from the already-flipped DOM, so that
  // render, and the bake after it, never sees the old theme (furniture-shadow.test
  // pins this). The bitmap is rendered at device pixels x stage scale, which keeps
  // it close to 1:1 on screen, but it can still resample when drawn rotated.
  useEffect(() => {
    // `|| 1`: a hidden (zero-width) container has scale 0, and a 0-size bitmap throws on draw.
    furnitureRef.current?.cache({ pixelRatio: stageScale * devicePixelRatio || 1 });
  });

  // Seats are drawn first so the table surface overlaps them — the look of
  // chairs tucked under a table rather than floating beside it.
  const width = table.shapeMetadata?.width ?? SHAPE_DEFAULTS[shape].width;
  const height = table.shapeMetadata?.height ?? SHAPE_DEFAULTS[shape].height;
  const seats = seatPlacements({ shape, capacity: table.capacity, width, height });
  const chair = fittedSeatSize({ shape, capacity: table.capacity, width, height });

  return (
    <Group
      name="table-group"
      opacity={dimmed ? DIMMED_OPACITY : 1}
      x={x}
      y={y}
      rotation={rotation}
      draggable={draggable}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onClick={handleClick}
      onTap={handleClick}
      onMouseEnter={onHover && (() => onHover(table.id))}
      onMouseLeave={onHover && (() => onHover(null))}
      onTouchStart={onHover && (() => onHover(table.id))}
      onTouchEnd={onHover && (() => onHover(null))}
      onTouchCancel={onHover && (() => onHover(null))}
    >
      <Rect
        ref={dragShadowRef as React.Ref<Konva.Rect>}
        x={-width / 2}
        y={-height / 2}
        width={width}
        height={height}
        cornerRadius={shape === "circle" ? width / 2 : TABLE_CORNER_RADIUS[shape]}
        name={DRAG_SHADOW_NAME}
        fill={fillColor}
        listening={false}
        shadowOpacity={0}
      />
      <Group ref={furnitureRef} name={FURNITURE_GROUP_NAME}>
        {seats.map((seat) => (
          // Seats have no identity of their own; their placement is deterministic
          // and distinct, so the position is the stable key.
          <SeatArt
            key={`${seat.x},${seat.y}`}
            x={seat.x}
            y={seat.y}
            rotation={seat.rotation}
            width={chair.width}
            height={chair.height}
            tableRotation={rotation}
          />
        ))}
        <TableArt
          shape={shape}
          width={width}
          height={height}
          fill={fillColor}
          stroke={isSelected ? themeColors.selectedStroke : FURNITURE_PALETTE.edge}
          strokeWidth={isSelected ? 3 : 1}
          tableRotation={rotation}
        />
      </Group>
      <TableLabel
        number={table.tableNumber || table.name}
        covers={hideCovers ? "" : `${table.minCovers}-${table.maxCovers ?? table.capacity}`}
        shape={shape}
        capacity={table.capacity}
        tableWidth={width}
        tableHeight={height}
        tableRotation={rotation}
        stageScale={stageScale}
        theme={labelTheme}
        glyph={glyphKeyFor(status, table.isActive)}
      />
    </Group>
  );
}

// Memoized so an SSE status delta for one table does not re-render every table on the canvas.
export const TableShape = memo(TableShapeComponent);
