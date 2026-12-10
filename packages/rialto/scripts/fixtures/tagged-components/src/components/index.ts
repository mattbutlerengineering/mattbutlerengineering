/** Fixture barrel for the registry generator's JSDoc tags and literal unions. */
export type PanelTone = "quiet" | "loud";
export type PanelLevel = 3 | 1 | 2;

/**
 * A panel.
 * @keyboard Escape - Closes the panel
 * @keyboard Tab / Shift+Tab - Cycles focus inside the panel
 * @keyboard focus - Moves to the first control on open
 * @invalid `open={false}` with `level={3}`: nothing renders.
 */
export interface PanelProps {
  /** Visual tone. @default "quiet" */
  tone?: PanelTone;
  level: PanelLevel;
  open?: boolean;
  width?: "sm" | number;
  title?: string;
}

export const Panel = (_props: PanelProps): null => null;

/**
 * A chip.
 * @keyboard Enter - Selects the chip
 */
export const Chip = (): null => null;

export const Rule = (): null => null;

export interface TagProps {
  variant?: string;
  /** Tag size. @default "lg" */
  size?: string;
  label?: string;
}

export const Tag = ({ variant = "info", size = "md" }: TagProps): null =>
  variant && size ? null : null;
