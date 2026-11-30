import { createElement, type ReactElement } from "react";
import { getIcon } from "@mattbutlerengineering/rialto";
import styles from "./ResourceChip.module.css";
import { RESOURCE_IDS, identityOf, isResourceId, type ResourceId, type Shape } from "./registry.js";

export type ResourceChipSize = 20 | 24 | 28 | 32;

export interface ResourceChipProps {
  /** A resource id; anything else renders nothing (never a placeholder hue). */
  readonly resource: string;
  /** 20, 24 or 32; 28 on a phone. Default 24. */
  readonly size?: ResourceChipSize;
}

/**
 * Resolved on first use, then cached, so a chip never creates a component while rendering. Not at
 * import time: a test that mocks rialto without `getIcon` can still import a page that holds a chip.
 */
let glyphs: ReadonlyMap<ResourceId, ReturnType<typeof getIcon>> | undefined;
function glyphOf(id: ResourceId): ReturnType<typeof getIcon> {
  glyphs ??= new Map(RESOURCE_IDS.map((rid) => [rid, getIcon(identityOf(rid).glyph)]));
  return glyphs.get(id);
}

const VIEWBOX = 24;
const GLYPH_BOX = 12;
const GLYPH_OFFSET = (VIEWBOX - GLYPH_BOX) / 2;

function Frame({ shape }: { readonly shape: Shape }): ReactElement {
  switch (shape) {
    case "circle":
      return <circle className={styles["frame"]} data-frame="circle" cx="12" cy="12" r="10.5" />;
    case "square":
      return (
        <rect
          className={styles["frame"]}
          data-frame="square"
          x="2"
          y="2"
          width="20"
          height="20"
          rx="5"
        />
      );
    case "hexagon":
      return (
        <polygon
          className={styles["frame"]}
          data-frame="hexagon"
          points="12,1.5 21,6.75 21,17.25 12,22.5 3,17.25 3,6.75"
        />
      );
  }
}

/** Props for the nested glyph svg; typed loosely so the data attribute is accepted. */
function glyphProps(glyph: string): Record<string, unknown> {
  return {
    className: styles["glyph"],
    "data-glyph": glyph,
    x: GLYPH_OFFSET,
    y: GLYPH_OFFSET,
    width: GLYPH_BOX,
    height: GLYPH_BOX,
    strokeWidth: 2,
  };
}

/** The one drawing of a resource's identity: a frame plus a glyph, decorative beside its label. */
export function ResourceChip({ resource, size = 24 }: ResourceChipProps): ReactElement | null {
  if (!isResourceId(resource)) return null;
  const { slot, shape, glyph } = identityOf(resource);
  const icon = glyphOf(resource);
  return (
    <svg
      className={styles["chip"]}
      data-identity={slot}
      data-resource={resource}
      width={size}
      height={size}
      viewBox={`0 0 ${VIEWBOX} ${VIEWBOX}`}
      aria-hidden="true"
      focusable="false"
    >
      <Frame shape={shape} />
      {icon === undefined ? null : createElement(icon, glyphProps(glyph))}
    </svg>
  );
}
