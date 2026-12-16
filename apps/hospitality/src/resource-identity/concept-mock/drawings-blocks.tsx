import type { ReactElement } from "react";
import { tone } from "../stickers/index.js";
import styles from "./concept-mock.module.css";

/*
 * Direction B, "cut blocks": flat solid shapes with no ink outline at all. The silhouette is read
 * from colour blocks and paper knock-outs, and the offset ink shadow is the only dark edge. Fewer
 * colours per drawing, bigger parts. The container is the object, the colour model is block fills
 * from token steps, the rendering is fill only.
 */

/** A gauge: three colour sectors, a paper hub and a needle, on a base bar. */
export function DashboardBlocks(): ReactElement {
  return (
    <>
      <path className={tone("green")} d="M24 35H5a19 19 0 0 1 9.500-16.450z" />
      <path className={tone("orange")} d="M24 35L14.500 18.550a19 19 0 0 1 19 0z" />
      <path className={tone("red")} d="M24 35L33.500 18.550A19 19 0 0 1 43 35z" />
      <path className={styles["paper"]} d="M14 35a10 10 0 0 1 20 0z" />
      <path className={tone("ink")} d="M22.200 36L33 19.500 26.200 37z" />
      <circle className={tone("ink")} cx="24" cy="35" r="3.200" />
      <rect className={tone("deep")} x="4" y="38" width="40" height="5" rx="2.500" />
    </>
  );
}

/** A clipboard holding the evening's sheet, a moon on the sheet's corner. */
export function BriefingBlocks(): ReactElement {
  return (
    <>
      <rect className={tone("deep")} x="7" y="6" width="34" height="38" rx="5" />
      <rect className={styles["paper"]} x="11" y="12" width="26" height="28" rx="2" />
      <rect className={tone("ink")} x="17" y="3" width="14" height="8" rx="3" />
      <rect className={tone("own")} x="14.500" y="26" width="19" height="3.600" rx="1.800" />
      <rect className={tone("own")} x="14.500" y="32.500" width="12" height="3.600" rx="1.800" />
      <path
        className={tone("orange")}
        d="M30 15.500a4.600 4.600 0 1 0 3.400 7.200 3.800 3.800 0 0 1-3.400-7.200z"
      />
    </>
  );
}

/** A vertical run of the evening: a spine, three stops and a card beside each. */
export function TimelineBlocks(): ReactElement {
  return (
    <>
      <rect className={tone("deep")} x="10.500" y="4" width="5" height="40" rx="2.500" />
      <circle className={tone("green")} cx="13" cy="9" r="5.500" />
      <circle className={tone("red")} cx="13" cy="24" r="5.500" />
      <circle className={tone("blue")} cx="13" cy="39" r="5.500" />
      <circle className={styles["paper"]} cx="13" cy="24" r="2" />
      <rect className={tone("own")} x="22" y="4.500" width="21" height="9" rx="2.500" />
      <rect className={tone("orange")} x="22" y="19.500" width="21" height="9" rx="2.500" />
      <rect className={tone("own")} x="22" y="34.500" width="21" height="9" rx="2.500" />
      <rect className={styles["paper"]} x="25" y="8" width="11" height="2.200" rx="1.100" />
      <rect className={styles["paper"]} x="25" y="23" width="14" height="2.200" rx="1.100" />
      <rect className={styles["paper"]} x="25" y="38" width="9" height="2.200" rx="1.100" />
    </>
  );
}

/** The arrivals bell: a dome, a knob and a base plate. */
export function HostBlocks(): ReactElement {
  return (
    <>
      <rect className={tone("ink")} x="21" y="7" width="6" height="6" rx="3" />
      <path className={tone("orange")} d="M7 32a17 17 0 0 1 34 0z" />
      <path
        className={tone("pale")}
        d="M12 27a12 12 0 0 1 5-8.600 1.500 1.500 0 0 1 1.700 2.400A9 9 0 0 0 15 27.500z"
      />
      <rect className={tone("deep")} x="3.500" y="33" width="41" height="6" rx="3" />
      <rect className={tone("own")} x="9" y="39.500" width="30" height="3.500" rx="1.750" />
    </>
  );
}
