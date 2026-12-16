import type { CSSProperties } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { PresenceMarker, Table } from "@mbe/types";
import { Text } from "@mattbutlerengineering/rialto";
import { SHAPE_DEFAULTS } from "./floor-plan-geometry.js";
import styles from "./PresenceOverlay.module.css";

/** Six token colours, indexed by a marker's `colorIndex` (wrapped). Colour is never the only cue: chips carry initials. */
export const PRESENCE_PALETTE: readonly string[] = [
  "var(--rialto-accent)",
  "var(--rialto-plum)",
  "var(--rialto-verdigris)",
  "var(--rialto-success)",
  "var(--rialto-warning)",
  "var(--rialto-neon-blue)",
];

/** Chips drawn per table before the rest collapse into "+N". */
const MAX_CHIPS = 2;

export interface PresenceOverlayProps {
  tables: readonly Table[];
  scale: number;
  presence: ReadonlyMap<string, readonly PresenceMarker[]>;
}

/** The marker's display name, or the translated fallback (never an email, never blank). */
export function presenceName(t: TFunction, marker: PresenceMarker): string {
  const name = marker.name?.trim();
  return name ? name : t("presence.fallbackName");
}

function initialsOf(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : [words[0]];
  return letters
    .map((word) => Array.from(word ?? "")[0] ?? "")
    .join("")
    .toUpperCase();
}

function colourFor(colorIndex: number): string {
  const index = Number.isInteger(colorIndex) ? Math.abs(colorIndex) : 0;
  return PRESENCE_PALETTE[index % PRESENCE_PALETTE.length] ?? PRESENCE_PALETTE[0]!;
}

/**
 * Coworker presence on the floor plan: a coloured ring on the table and initials chips below it
 * (clear of the centred table label). Pure HTML layered on the canvas like
 * `TableSelectionOverlay`, so colours come from `var(--rialto-*)`; it never takes the pointer.
 * Ring appearance is instant: no animation to gate for reduced motion.
 */
export function PresenceOverlay({ tables, scale, presence }: PresenceOverlayProps) {
  const { t } = useTranslation();
  return (
    <div className={styles.overlay} data-testid="presence-overlay">
      {tables.map((table) => {
        const markers = presence.get(table.id);
        if (!markers || markers.length === 0) return null;
        const x = table.shapeMetadata?.x ?? 100;
        const y = table.shapeMetadata?.y ?? 100;
        const shape = table.shapeMetadata?.shape ?? "rectangle";
        const width = table.shapeMetadata?.width ?? SHAPE_DEFAULTS[shape].width;
        const height = table.shapeMetadata?.height ?? SHAPE_DEFAULTS[shape].height;
        const collapsed = markers.length > MAX_CHIPS;
        const shown = collapsed ? markers.slice(0, 1) : markers;
        const first = markers[0];
        return (
          <div key={table.id}>
            <div
              className={styles.ring}
              data-presence-ring={table.id}
              style={
                {
                  left: x * scale,
                  top: y * scale,
                  width: width * scale,
                  height: height * scale,
                  "--presence-colour": colourFor(first?.colorIndex ?? 0),
                } as CSSProperties
              }
            />
            <div
              className={styles.chips}
              style={{ left: x * scale, top: (y + height / 2) * scale }}
            >
              {shown.map((marker) => {
                const name = presenceName(t, marker);
                return (
                  <Text
                    key={marker.userId}
                    role="img"
                    aria-label={name}
                    className={styles.chip}
                    style={{ "--presence-colour": colourFor(marker.colorIndex) } as CSSProperties}
                  >
                    <Text as="span" className={styles.initials} aria-hidden="true">
                      {initialsOf(name)}
                    </Text>
                    <Text as="span" className={styles.name} aria-hidden="true">
                      {name}
                    </Text>
                  </Text>
                );
              })}
              {collapsed && (
                <Text as="span" className={styles.more}>
                  {`+${markers.length - shown.length}`}
                </Text>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
