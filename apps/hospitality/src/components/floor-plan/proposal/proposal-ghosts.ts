import type { FloorPlanProposal, FloorPlanProposalRow, Table } from "@mbe/types";
import { SHAPE_DEFAULTS } from "../floor-plan-geometry.js";

/** One proposed change as the canvas outlines it. `x`/`y` are the table's centre. */
export interface TableGhost {
  readonly key: string;
  readonly kind: "add" | "change" | "remove" | "blocked";
  readonly shape: "rectangle" | "circle" | "square";
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly label: string;
  readonly highlighted: boolean;
}

/** What an update changes, before and after: "4 → 2", "T1 → Window 1". */
function changeLabel(row: Extract<FloorPlanProposalRow, { op: "update" }>, table: Table): string {
  const parts = [
    ...(row.name === undefined ? [] : [`${table.name} → ${row.name}`]),
    ...(row.seats === undefined ? [] : [`${table.capacity} → ${row.seats}`]),
  ];
  return parts.join(", ") || table.name;
}

function ghostOf(
  row: FloorPlanProposalRow,
  tables: ReadonlyMap<string, Table>
): Omit<TableGhost, "key" | "highlighted"> | null {
  if (row.op === "add") {
    const { shape, x, y, width, height, name } = row;
    return { kind: "add", shape, x, y, width, height, label: name };
  }
  const table = tables.get(row.tableId);
  const at = table?.shapeMetadata;
  if (!table || !at) return null;
  const shape = (row.op === "update" && row.shape) || at.shape;
  const size = shape === at.shape ? at : SHAPE_DEFAULTS[shape];
  const base = { shape, x: at.x, y: at.y, width: size.width, height: size.height };
  return row.op === "remove"
    ? { ...base, kind: "remove", label: table.name }
    : {
        ...base,
        kind: "change",
        x: row.x ?? at.x,
        y: row.y ?? at.y,
        label: changeLabel(row, table),
      };
}

/**
 * The outlines for a proposal's rows: the checked rows, the highlighted one and
 * every blocked one. `checked` and `highlighted` are row indexes.
 */
export function proposalGhosts(
  proposal: FloorPlanProposal,
  tables: readonly Table[],
  checked: ReadonlySet<number>,
  highlighted: number | null
): TableGhost[] {
  const byId = new Map(tables.map((t) => [t.id, t]));
  const blocked = new Set(proposal.blocked.map((b) => b.tableId));
  return proposal.rows.flatMap((row, index) => {
    const isBlocked = row.op !== "add" && blocked.has(row.tableId);
    if (!isBlocked && !checked.has(index) && highlighted !== index) return [];
    const ghost = ghostOf(row, byId);
    if (!ghost) return [];
    return [
      {
        ...ghost,
        ...(isBlocked ? { kind: "blocked" as const } : {}),
        key: `${proposal.proposalId}-${index}`,
        highlighted: highlighted === index,
      },
    ];
  });
}
