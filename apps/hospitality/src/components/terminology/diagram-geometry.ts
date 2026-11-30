/** The relationship diagram's geometry, in SVG user units. A node is a box on a grid cell. */

export const CELL_WIDTH = 146;
export const CELL_HEIGHT = 64;
export const NODE_WIDTH = 130;
export const NODE_HEIGHT = 38;

/** A node with a chip: the chip sits at the start edge and the label takes the room beside it. */
export const CHIP_SIZE = 20;
export const CHIP_INSET = 6;
const LABEL_GAP = 6;
const LABEL_END_PAD = 4;
/** Room for a label beside the chip; a measured 6.5 user units per character at the label size. */
export const CHIP_LABEL_ROOM = NODE_WIDTH - CHIP_INSET - CHIP_SIZE - LABEL_GAP - LABEL_END_PAD;
export const LABEL_CHAR_WIDTH = 6.6;

/** The x the label is centred on in a node with a chip, given the node's centre x. */
export function chipLabelCenterX(centerX: number): number {
  return centerX - NODE_WIDTH / 2 + CHIP_INSET + CHIP_SIZE + LABEL_GAP + CHIP_LABEL_ROOM / 2;
}

/** A label longer than this wraps onto two lines inside its box. */
const ONE_LINE_LIMIT = 13;

/** One or two lines: a long label breaks at the space (or after an apostrophe, as in the French
 *  "d'établissements") nearest its middle. */
export function labelLines(label: string): readonly string[] {
  if (label.length <= ONE_LINE_LIMIT || !/[ '\u2019]/.test(label)) return [label];
  const middle = label.length / 2;
  const spaces = [...label.matchAll(/ /g)].map((m) => ({ at: m.index, skip: 1 }));
  const elisions = [...label.matchAll(/['\u2019](?=\S)/g)].map((m) => ({
    at: m.index + 1,
    skip: 0,
  }));
  const breaks = [...spaces, ...elisions];
  const best = breaks.reduce((a, b) => (Math.abs(b.at - middle) < Math.abs(a.at - middle) ? b : a));
  return [label.slice(0, best.at), label.slice(best.at + best.skip)];
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export function nodeCenter([column, row]: readonly [number, number]): Point {
  return { x: CELL_WIDTH / 2 + column * CELL_WIDTH, y: CELL_HEIGHT / 2 + row * CELL_HEIGHT };
}

/** Where the line from `from`'s centre to `to`'s centre leaves `from`'s box. */
function edgeOfBox(from: Point, to: Point): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const scale = Math.min(
    dx === 0 ? Infinity : NODE_WIDTH / 2 / Math.abs(dx),
    dy === 0 ? Infinity : NODE_HEIGHT / 2 / Math.abs(dy)
  );
  return { x: from.x + dx * scale, y: from.y + dy * scale };
}

/** An arrow from one box's edge to the other's, so the head lands on the target box. */
export function edgeBetween(
  from: readonly [number, number],
  to: readonly [number, number]
): { readonly start: Point; readonly end: Point } {
  const a = nodeCenter(from);
  const b = nodeCenter(to);
  return { start: edgeOfBox(a, b), end: edgeOfBox(b, a) };
}

/** The diagram's size: the grid columns and rows its nodes occupy. */
export function diagramSize(cells: readonly (readonly [number, number])[]): {
  readonly width: number;
  readonly height: number;
} {
  const columns = Math.max(...cells.map(([column]) => column)) + 1;
  const rows = Math.max(...cells.map(([, row]) => row)) + 1;
  return { width: columns * CELL_WIDTH, height: rows * CELL_HEIGHT };
}
