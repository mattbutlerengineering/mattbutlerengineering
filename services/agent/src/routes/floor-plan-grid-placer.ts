/** A table's centre and footprint on the floor plan canvas. */
export interface PlacedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PlanCanvas {
  readonly width: number;
  readonly height: number;
  readonly gridSize: number;
}

/**
 * The centre of the first free grid cell for a table of `size`, scanning left to
 * right then top to bottom, one grid square clear of every other table. Null
 * when the canvas has no room.
 */
export function placeOnGrid(
  canvas: PlanCanvas,
  size: { readonly width: number; readonly height: number },
  existing: readonly PlacedRect[]
): { x: number; y: number } | null {
  const { gridSize } = canvas;
  const free = (x: number, y: number) =>
    existing.every(
      (t) =>
        Math.abs(x - t.x) >= (size.width + t.width) / 2 + gridSize ||
        Math.abs(y - t.y) >= (size.height + t.height) / 2 + gridSize
    );
  const firstLine = (extent: number) => Math.ceil(extent / 2 / gridSize) * gridSize;

  for (let y = firstLine(size.height); y + size.height / 2 <= canvas.height; y += gridSize) {
    for (let x = firstLine(size.width); x + size.width / 2 <= canvas.width; x += gridSize) {
      if (free(x, y)) return { x, y };
    }
  }
  return null;
}
