import { Fragment } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Text } from "@mattbutlerengineering/rialto";
import type { Table } from "@mbe/types";
import { SHAPE_DEFAULTS } from "./floor-plan-geometry.js";
import type { TableDisplayStatus } from "./table-status.js";
import {
  STATUS_LABEL_KEY,
  glyphKeyFor,
  type StatusGlyphKey,
  type StatusLabelKeys,
} from "./table-status-glyph.js";
import { GuestSignalBadgeChip } from "../timeline/GuestSignalBadgeChip.js";
import type { GuestSignalBadge } from "../timeline/guest-signal-badge.js";
import { useChatHighlight } from "../../contexts/ChatHighlightContext.js";
import styles from "./TableSelectionOverlay.module.css";

export interface FloorPlanTableSuggestion {
  tableId: string;
  rank: number;
  reason: string;
}

export interface TableSelectionOverlayProps {
  tables: Table[];
  scale: number;
  selectedTableId: string | null;
  /** Every picked table, for a caller that picks several. */
  selectedTableIds?: ReadonlySet<string>;
  onSelect: (tableId: string) => void;
  /**
   * Live status per table. When supplied, each button's name carries the status
   * ("Table 4, Needs bussing"), so the canvas glyph is the only place it is drawn
   * and nothing is announced twice. Omitted in editor-only usage.
   */
  tableStatuses?: ReadonlyMap<string, TableDisplayStatus>;
  /** On My Way badges by table id, drawn above the table's top edge. */
  guestSignalBadges?: ReadonlyMap<string, GuestSignalBadge>;
  /** Suggested top-pick / runner-up tables for the active Host Stand party (#12760). */
  suggestedTables?: readonly FloorPlanTableSuggestion[];
  /** Keyboard focus moved onto a table (its id) or off it (null). Omitted = not reported. */
  onTableFocus?: (tableId: string | null) => void;
  /** What each status is called; defaults to the staff names. */
  statusLabelKeys?: StatusLabelKeys;
}

function tableAriaLabel(
  t: TFunction,
  label: string,
  status: StatusGlyphKey | null,
  labelKeys: StatusLabelKeys
): string {
  return status === null
    ? t("floorPlan.canvas.tableAria", { label })
    : t("floorPlan.canvas.tableAriaWithStatus", { label, status: t(labelKeys[status]) });
}

/**
 * Konva canvases are not natively keyboard-focusable, so table selection on
 * the floor plan is otherwise reachable only via mouse/touch. This renders
 * one native `<button>` per table, positioned to coincide with its rendered
 * Konva shape, purely so keyboard users can Tab to and select a table. Mouse
 * interaction still goes straight through to the canvas (see `.overlay`'s
 * `pointer-events: none` in the CSS module) so drag-and-drop is unaffected.
 *
 * Selecting via `onSelect` reuses the same callback pointer clicks use, so
 * `FloorPlanEditorPage`'s existing Arrow-key move / Delete / Escape handling
 * becomes reachable once a table is keyboard-selected.
 */
export function TableSelectionOverlay({
  tables,
  scale,
  selectedTableId,
  selectedTableIds,
  onSelect,
  tableStatuses,
  guestSignalBadges,
  suggestedTables,
  onTableFocus,
  statusLabelKeys = STATUS_LABEL_KEY,
}: TableSelectionOverlayProps) {
  const { t } = useTranslation();
  const highlight = useChatHighlight();
  const suggestionsById = suggestedTables
    ? new Map(suggestedTables.map((item) => [item.tableId, item]))
    : null;
  return (
    <div className={styles.overlay}>
      {tables.map((table) => {
        const x = table.shapeMetadata?.x ?? 100;
        const y = table.shapeMetadata?.y ?? 100;
        const shape = table.shapeMetadata?.shape ?? "rectangle";
        const width = table.shapeMetadata?.width ?? SHAPE_DEFAULTS[shape].width;
        const height = table.shapeMetadata?.height ?? SHAPE_DEFAULTS[shape].height;
        const isSelected = table.id === selectedTableId || Boolean(selectedTableIds?.has(table.id));

        const badge = guestSignalBadges?.get(table.id);
        const suggestion = suggestionsById?.get(table.id);
        const isHighlighted = highlight?.kind === "table" && highlight.id === table.id;

        return (
          <Fragment key={table.id}>
            {badge && (
              <GuestSignalBadgeChip
                badge={badge}
                className={styles.guestSignalBadge}
                style={{ left: x * scale, top: (y - height / 2) * scale }}
              />
            )}
            {suggestion && (
              <Text
                as="span"
                className={
                  suggestion.rank === 1 ? styles.suggestionBadgePrimary : styles.suggestionBadge
                }
                data-suggestion-rank={suggestion.rank}
                style={{ left: x * scale, top: (y - height / 2) * scale }}
                aria-hidden="true"
              >
                #{suggestion.rank}
              </Text>
            )}
            {/* eslint-disable-next-line mbe-local/prefer-rialto-components -- invisible, Konva-shape-coincident hit target requires a native, unstyled button element */}
            <button
              type="button"
              className={[
                styles.tableButton,
                suggestion?.rank === 1
                  ? styles.suggestedPrimary
                  : suggestion
                    ? styles.suggestedSecondary
                    : "",
                isHighlighted ? styles.chatHighlighted : "",
              ]
                .filter(Boolean)
                .join(" ")}
              data-table-id={table.id}
              data-suggestion-rank={suggestion?.rank}
              data-chat-highlighted={isHighlighted ? "true" : undefined}
              title={suggestion?.reason}
              style={{
                left: x * scale,
                top: y * scale,
                width: width * scale,
                height: height * scale,
              }}
              aria-pressed={isSelected}
              aria-label={tableAriaLabel(
                t,
                table.tableNumber || table.name,
                // A table the feed has not reported (before the first snapshot) has no
                // known status: say nothing rather than a guess.
                glyphKeyFor(tableStatuses?.get(table.id), table.isActive),
                statusLabelKeys
              )}
              onClick={() => onSelect(table.id)}
              onFocus={onTableFocus && (() => onTableFocus(table.id))}
              onBlur={onTableFocus && (() => onTableFocus(null))}
            />
          </Fragment>
        );
      })}
    </div>
  );
}
