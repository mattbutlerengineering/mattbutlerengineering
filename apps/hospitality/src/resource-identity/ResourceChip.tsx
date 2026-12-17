import type { ReactElement } from "react";
import styles from "./ResourceChip.module.css";
import { isStickerId, slotOfSticker } from "./registry.js";
import { STICKERS, STICKER_GRID, tone } from "./stickers/index.js";

export type ResourceChipSize = 20 | 24 | 28 | 32;

export interface ResourceChipProps {
  /** A resource or concept id; anything else renders nothing (never a placeholder hue). */
  readonly resource: string;
  /** 20, 24 or 32; 28 on a phone. Default 24. */
  readonly size?: ResourceChipSize;
}

/** The hard shadow's offset in grid units: right, then down. */
const SHADOW_X = 2;
const SHADOW_Y = 2.5;

/** The one drawing of a resource's identity: a sticker with no frame, decorative beside its label. */
export function ResourceChip({ resource, size = 24 }: ResourceChipProps): ReactElement | null {
  if (!isStickerId(resource)) return null;
  const Sticker = STICKERS[resource];
  const slot = slotOfSticker(resource);
  return (
    <svg
      className={styles["chip"]}
      data-identity={slot}
      data-resource={resource}
      data-testid={`resource-sticker-${resource}`}
      width={size}
      height={size}
      viewBox={`0 0 ${STICKER_GRID} ${STICKER_GRID}`}
      aria-hidden="true"
      focusable="false"
    >
      {/* The shadow is the sticker again in ink, offset inside the svg, so it scales with the
          rendered size at every breakpoint and needs no CSS filter. */}
      <g
        className={tone("shadow")}
        data-sticker-shadow={resource}
        transform={`translate(${SHADOW_X} ${SHADOW_Y})`}
      >
        <Sticker />
      </g>
      {/* Sticker fills always use the bright dark-theme palette; ink and paper follow the page. */}
      <g data-theme="dark">
        <g className={tone("sticker")} data-identity={slot} data-sticker={resource}>
          <Sticker />
        </g>
      </g>
    </svg>
  );
}
