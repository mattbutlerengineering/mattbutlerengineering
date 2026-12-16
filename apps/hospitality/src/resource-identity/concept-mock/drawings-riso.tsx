import type { ReactElement } from "react";
import { tone } from "../stickers/index.js";
import styles from "./concept-mock.module.css";

/*
 * Direction C, "two-ink print": a monoline ink drawing over spot colour printed slightly off
 * register, like a risograph. No filled outline and no hard shadow: the offset spot colour is the
 * depth. The container is open line work, the colour model is one or two spot colours, the
 * rendering is stroke only over unbounded blobs.
 */

/** Four bento tiles in line, two of them printed in spot colour. */
export function DashboardRiso(): ReactElement {
  return (
    <>
      <g className={styles["spot"]}>
        <rect className={tone("own")} x="7" y="8" width="22" height="22" rx="3" />
        <rect className={tone("orange")} x="7" y="33" width="38" height="11" rx="3" />
        <rect className={tone("blue")} x="32" y="8" width="13" height="9" rx="3" />
      </g>
      <g className={styles["lines"]}>
        <rect x="5" y="6" width="22" height="22" rx="3" />
        <rect x="30" y="6" width="13" height="9" rx="3" />
        <rect x="30" y="18" width="13" height="10" rx="3" />
        <rect x="5" y="31" width="38" height="11" rx="3" />
        <path d="M9 23l5-6 4 3 6-8" />
        <path d="M9 36.500h14M9 39h8" />
        <circle cx="36.500" cy="23" r="2.800" />
      </g>
    </>
  );
}

/** A place setting seen from above, with a moon over the knife. */
export function BriefingRiso(): ReactElement {
  return (
    <>
      <g className={styles["spot"]}>
        <circle className={tone("own")} cx="26" cy="30" r="11" />
        <path className={tone("orange")} d="M41 4a7 7 0 1 0 5 11 5.800 5.800 0 0 1-5-11z" />
      </g>
      <g className={styles["lines"]}>
        <circle cx="24" cy="28" r="11" />
        <circle cx="24" cy="28" r="6.500" />
        <path d="M4.500 15v7a2.500 2.500 0 0 0 5 0v-7M7 15v28" />
        <path d="M42 22c-3.500 2.500-3.500 9-3.500 14H42zM42 36v8" />
        <path d="M39 3a7 7 0 1 0 5 11 5.800 5.800 0 0 1-5-11z" />
      </g>
    </>
  );
}

/** A rail strung with three evening stops, a ruler under it and a pin for now. */
export function TimelineRiso(): ReactElement {
  return (
    <>
      <g className={styles["spot"]}>
        <circle className={tone("green")} cx="12" cy="29" r="5" />
        <circle className={tone("blue")} cx="24" cy="29" r="5" />
        <circle className={tone("own")} cx="36" cy="29" r="5" />
        <path className={tone("red")} d="M36 6a6 6 0 0 1 6 6c0 5-6 9-6 9s-6-4-6-9a6 6 0 0 1 6-6z" />
      </g>
      <g className={styles["lines"]}>
        <path d="M3 27h42" />
        <circle cx="10.500" cy="27" r="5" />
        <circle cx="22.500" cy="27" r="5" />
        <circle cx="34.500" cy="27" r="5" />
        <path d="M34.500 4.500a6 6 0 0 1 6 6c0 5-6 9-6 9s-6-4-6-9a6 6 0 0 1 6-6z" />
        <path d="M4 36v6M10 36v4M16 36v6M22 36v4M28 36v6M34 36v4M40 36v6" />
      </g>
    </>
  );
}

/** The reservation book open on the host stand, with a ribbon marking tonight. */
export function HostRiso(): ReactElement {
  return (
    <>
      <g className={styles["spot"]}>
        <path className={tone("own")} d="M6 14q10-4 20 0v28q-10-4-20 0z" />
        <path className={tone("orange")} d="M35 31h5v14l-2.500-2.500L35 45z" />
      </g>
      <g className={styles["lines"]}>
        <path d="M4 12q10-4 20 0v28q-10-4-20 0z" />
        <path d="M44 12q-10-4-20 0v28q10-4 20 0z" />
        <path d="M8.500 18q5-1.500 11 0M8.500 24q5-1.500 11 0M8.500 30q5-1.500 11 0" />
        <path d="M28.500 18q5-1.500 11 0M28.500 24q5-1.500 11 0" />
        <path d="M33 29h5v14l-2.500-2.500L33 43z" />
      </g>
    </>
  );
}
