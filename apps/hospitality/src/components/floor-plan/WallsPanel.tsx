import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, EmptyState, Heading, Input, Stack } from "@mattbutlerengineering/rialto";
import type { WallLayout } from "@mbe/types";
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  clampThickness,
  createWall,
  snapToGrid,
} from "./floor-plan-geometry.js";
import styles from "./WallsPanel.module.css";

export interface WallsPanelProps {
  walls: readonly WallLayout[];
  selectedId: string | null;
  onChange: (walls: WallLayout[]) => void;
  onSelect: (wallId: string | null) => void;
  /**
   * The plan's own canvas, which the coordinate inputs clamp against. Defaults
   * to 800x600 for a plan whose `layoutJson` carries no dimensions; room
   * templates (#7256) create plans up to 2000x1200, and clamping those to the
   * default silently shortens any wall that reaches past it — typing 1201 for
   * a 1200-wide plan's End X would snap it to 800, losing 400 units, and
   * FloorPlanEditorPage would persist that.
   */
  planWidth?: number;
  planHeight?: number;
}

type CoordKey = "x1" | "y1" | "x2" | "y2";

const clampTo = (v: number, max: number) => Math.min(Math.max(v, 0), max);

/**
 * A number the wall takes at once when it fits as typed, and otherwise adjusted, on Enter or when
 * the field is left. Adjusting each keystroke would turn the "3" of 300 into 0.
 */
function CommittedNumber({
  label,
  value,
  adjust,
  onCommit,
}: {
  label: string;
  value: number;
  adjust: (typed: number) => number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const numberIn = (text: string | null) => {
    const typed = Number(text);
    return text?.trim() && Number.isFinite(typed) ? typed : null;
  };
  const commit = () => {
    const typed = numberIn(draft);
    if (typed !== null) onCommit(adjust(typed));
    setDraft(null);
  };
  return (
    <Input
      label={label}
      type="number"
      value={draft ?? value}
      onChange={(e) => {
        const typed = numberIn(e.target.value);
        const fits = typed !== null && adjust(typed) === typed;
        if (fits) onCommit(typed);
        setDraft(fits ? null : e.target.value);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
      }}
    />
  );
}

/**
 * The keyboard path for walls: every pointer affordance on the canvas (select, drag an endpoint,
 * re-thickness, delete, add) has a button or number field here.
 */
export function WallsPanel({
  walls,
  selectedId,
  onChange,
  onSelect,
  planWidth = CANVAS_WIDTH,
  planHeight = CANVAS_HEIGHT,
}: WallsPanelProps) {
  const { t } = useTranslation();
  const selected = walls.find((w) => w.id === selectedId) ?? null;

  const add = (kind: "wall" | "window") => {
    const wall = createWall(kind, walls);
    onChange([...walls, wall]);
    onSelect(wall.id);
  };

  const patch = (change: Partial<WallLayout>) =>
    onChange(walls.map((w) => (w.id === selectedId ? { ...w, ...change } : w)));

  const coord = (wall: WallLayout, key: CoordKey, label: string, max: number) => (
    <CommittedNumber
      label={label}
      value={wall[key]}
      adjust={(n) => clampTo(snapToGrid(n), max)}
      onCommit={(n) => patch({ [key]: n })}
    />
  );

  return (
    <section className={styles.panel} aria-labelledby="walls-panel-title">
      <Heading level={2} size={6} id="walls-panel-title">
        {t("floorPlan.walls.title")}
      </Heading>
      <Stack gap="sm" direction="row">
        <Button onClick={() => add("wall")}>{t("floorPlan.walls.addWall")}</Button>
        <Button onClick={() => add("window")}>{t("floorPlan.walls.addWindow")}</Button>
      </Stack>

      {walls.length === 0 ? (
        <EmptyState
          illustration="floor-plans"
          size="sm"
          heading={t("floorPlan.walls.empty")}
          description={t("floorPlan.walls.title")}
        />
      ) : (
        <Stack gap="xs">
          {walls.map((w, i) => (
            <Button
              key={w.id}
              aria-pressed={w.id === selectedId}
              onClick={() => onSelect(w.id === selectedId ? null : w.id)}
            >
              {t(w.wallType === "window" ? "floorPlan.walls.windowN" : "floorPlan.walls.wallN", {
                n: i + 1,
              })}
            </Button>
          ))}
        </Stack>
      )}

      {selected && (
        <Stack gap="sm" key={selected.id}>
          {coord(selected, "x1", t("floorPlan.walls.startX"), planWidth)}
          {coord(selected, "y1", t("floorPlan.walls.startY"), planHeight)}
          {coord(selected, "x2", t("floorPlan.walls.endX"), planWidth)}
          {coord(selected, "y2", t("floorPlan.walls.endY"), planHeight)}
          <CommittedNumber
            label={t("floorPlan.walls.thickness")}
            value={selected.thickness}
            adjust={clampThickness}
            onCommit={(thickness) => patch({ thickness })}
          />
          <Button
            onClick={() => {
              onChange(walls.filter((w) => w.id !== selected.id));
              onSelect(null);
            }}
          >
            {t("floorPlan.walls.delete")}
          </Button>
        </Stack>
      )}
    </section>
  );
}
