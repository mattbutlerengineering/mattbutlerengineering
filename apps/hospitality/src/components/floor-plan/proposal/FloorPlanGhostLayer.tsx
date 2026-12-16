import type { TableGhost } from "./proposal-ghosts.js";
import styles from "./FloorPlanGhostLayer.module.css";

export interface FloorPlanGhostLayerProps {
  readonly ghosts: readonly TableGhost[];
  /** The plan's own canvas, and the size it is drawn at. */
  readonly planWidth: number;
  readonly planHeight: number;
  readonly width: number;
  readonly height: number;
}

/** The "!" a blocked table carries, so the warning does not rest on colour. */
const WARNING_MARK = "!";

function Ghost({ ghost }: { readonly ghost: TableGhost }) {
  const { kind, shape, x, y, width, height, label, highlighted } = ghost;
  const left = x - width / 2;
  const top = y - height / 2;
  return (
    <g
      data-ghost={kind}
      data-testid={`floor-ghost-${kind}`}
      data-highlighted={highlighted}
      className={styles[kind]}
    >
      {shape === "circle" ? (
        <ellipse className={styles.outline} cx={x} cy={y} rx={width / 2} ry={height / 2} />
      ) : (
        <rect className={styles.outline} x={left} y={top} width={width} height={height} />
      )}
      {kind === "remove" && (
        <line className={styles.strike} x1={left} y1={top + height} x2={left + width} y2={top} />
      )}
      <text className={styles.label} x={x} y={top - 4}>
        {kind === "blocked" ? `${WARNING_MARK} ${label}` : label}
      </text>
    </g>
  );
}

/**
 * A proposal's outlines over the floor plan canvas. Read-only: it takes no
 * pointer events, and the proposal panel says the same changes in words.
 */
export function FloorPlanGhostLayer({
  ghosts,
  planWidth,
  planHeight,
  width,
  height,
}: FloorPlanGhostLayerProps) {
  if (ghosts.length === 0) return null;
  return (
    <svg
      className={styles.layer}
      aria-hidden="true"
      viewBox={`0 0 ${planWidth} ${planHeight}`}
      width={width}
      height={height}
    >
      {ghosts.map(({ key, ...ghost }) => (
        <Ghost key={key} ghost={{ key, ...ghost }} />
      ))}
    </svg>
  );
}
