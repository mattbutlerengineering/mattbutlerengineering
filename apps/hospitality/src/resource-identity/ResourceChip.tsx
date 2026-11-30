import type { CSSProperties, ReactElement } from "react";
import styles from "./ResourceChip.module.css";
import { identityOf, isResourceId } from "./registry.js";
import { STICKERS, STICKER_GRID, tone } from "./stickers/index.js";

export type ResourceChipSize = 20 | 24 | 28 | 32;

export interface ResourceChipProps {
  /** A resource id; anything else renders nothing (never a placeholder hue). */
  readonly resource: string;
  /** 20, 24 or 32; 28 on a phone. Default 24. */
  readonly size?: ResourceChipSize;
}

/** One grid unit in px, so the hard shadow keeps its proportion at every chip size. */
function unitStyle(size: number): CSSProperties {
  return { "--sticker-unit": `${size / STICKER_GRID}px` } as CSSProperties;
}

/** The one drawing of a resource's identity: a sticker with no frame, decorative beside its label. */
export function ResourceChip({ resource, size = 24 }: ResourceChipProps): ReactElement | null {
  if (!isResourceId(resource)) return null;
  const Sticker = STICKERS[resource];
  const { slot } = identityOf(resource);
  return (
    <svg
      className={styles["chip"]}
      style={unitStyle(size)}
      data-identity={slot}
      data-resource={resource}
      width={size}
      height={size}
      viewBox={`0 0 ${STICKER_GRID} ${STICKER_GRID}`}
      aria-hidden="true"
      focusable="false"
    >
      {/* Sticker fills always use the bright dark-theme palette; ink and paper follow the page. */}
      <g data-theme="dark">
        <g className={tone("sticker")} data-identity={slot} data-sticker={resource}>
          <Sticker />
        </g>
      </g>
    </svg>
  );
}
