import type { ReactElement } from "react";
import { STICKER_GRID, tone } from "../stickers/index.js";
import type { IdentitySlot } from "../registry.js";
import styles from "./concept-mock.module.css";
import type { MockConcept, MockDirection } from "./mock-ids.js";
import { BriefingBlocks, DashboardBlocks, HostBlocks, TimelineBlocks } from "./drawings-blocks.js";
import { BriefingRiso, DashboardRiso, HostRiso, TimelineRiso } from "./drawings-riso.js";
import {
  BriefingSticker,
  DashboardSticker,
  HostSticker,
  TimelineSticker,
} from "./drawings-sticker.js";

/** Which of the 21 identity slots paints each mock. A pick for the mock only, not a decision. */
const MOCK_SLOT: Readonly<Record<MockConcept, IdentitySlot>> = {
  dashboard: "place-1",
  briefing: "offering-1",
  timeline: "hours-1",
  host: "guest-1",
};

const DRAWINGS: Readonly<Record<MockDirection, Readonly<Record<MockConcept, () => ReactElement>>>> =
  {
    sticker: {
      dashboard: DashboardSticker,
      briefing: BriefingSticker,
      timeline: TimelineSticker,
      host: HostSticker,
    },
    blocks: {
      dashboard: DashboardBlocks,
      briefing: BriefingBlocks,
      timeline: TimelineBlocks,
      host: HostBlocks,
    },
    riso: {
      dashboard: DashboardRiso,
      briefing: BriefingRiso,
      timeline: TimelineRiso,
      host: HostRiso,
    },
  };

/** The shadow and body classes of each direction; the riso print draws its own depth. */
const BODY_CLASS: Readonly<Record<MockDirection, string>> = {
  sticker: tone("sticker"),
  blocks: styles["flat"] ?? "",
  riso: "",
};

const SHADOW_CLASS: Readonly<Record<MockDirection, string | null>> = {
  sticker: tone("shadow"),
  blocks: styles["flatShadow"] ?? "",
  riso: null,
};

const SHADOW_X = 2;
const SHADOW_Y = 2.5;

/** A mock chip: the same svg anatomy as `ResourceChip`, for a concept that has no sticker yet. */
export function MockChip({
  concept,
  direction,
  size,
}: {
  readonly concept: MockConcept;
  readonly direction: MockDirection;
  readonly size: number;
}): ReactElement {
  const Drawing = DRAWINGS[direction][concept];
  const slot = MOCK_SLOT[concept];
  const shadowClass = SHADOW_CLASS[direction];
  return (
    <svg
      className={styles["chip"]}
      data-identity={slot}
      data-mock-concept={concept}
      data-mock-direction={direction}
      width={size}
      height={size}
      viewBox={`0 0 ${STICKER_GRID} ${STICKER_GRID}`}
      aria-hidden="true"
      focusable="false"
    >
      {shadowClass !== null && (
        <g className={shadowClass} transform={`translate(${SHADOW_X} ${SHADOW_Y})`}>
          <Drawing />
        </g>
      )}
      <g data-theme="dark">
        <g className={BODY_CLASS[direction]} data-identity={slot}>
          <Drawing />
        </g>
      </g>
    </svg>
  );
}
