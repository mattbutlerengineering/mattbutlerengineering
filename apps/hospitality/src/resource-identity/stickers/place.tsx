import type { ReactElement } from "react";
import { tone } from "./tones.js";

/** Two shopfronts, one behind the other: the venue sticker, more than once. */
export function VenueGroupSticker(): ReactElement {
  return (
    <>
      <rect x="23" y="16" width="19" height="18" rx="1.500" />
      <rect
        className={tone("blue", "thin")}
        x="33.500"
        y="22.500"
        width="5.500"
        height="5.500"
        rx="1"
      />
      <path
        className={tone("own")}
        d="M24 8h17l3 7.500a3.670 3.200 0 0 1-7.330 0 3.670 3.200 0 0 1-7.330 0 3.670 3.200 0 0 1-7.340 0z"
      />
      <rect x="5" y="25" width="23" height="17" rx="2" />
      <rect className={tone("orange", "thin")} x="18.500" y="31" width="5.500" height="11" />
      <rect className={tone("blue", "thin")} x="8.500" y="30.500" width="6.500" height="6" rx="1" />
      <path
        className={tone("own")}
        d="M6 16h21l3.500 8a3.500 3.300 0 0 1-7 0 3.500 3.300 0 0 1-7 0 3.500 3.300 0 0 1-7 0 3.500 3.300 0 0 1-7 0z"
      />
    </>
  );
}

/** A shopfront under a scalloped awning. */
export function VenueSticker(): ReactElement {
  return (
    <>
      <rect x="10" y="19" width="28" height="21" rx="2" />
      <rect className={tone("orange")} x="27" y="27" width="7" height="13" />
      <rect className={tone("blue")} x="13.500" y="26" width="9" height="7.500" rx="1" />
      <path
        className={tone("own")}
        d="M11 8h26l4 10a4.250 3.800 0 0 1-8.500 0 4.250 3.800 0 0 1-8.500 0 4.250 3.800 0 0 1-8.500 0 4.250 3.800 0 0 1-8.500 0z"
      />
    </>
  );
}

/** A plan from above: walls, a round table and a bar. */
export function FloorPlanSticker(): ReactElement {
  return (
    <>
      <rect className={tone("pale")} x="6" y="8" width="36" height="32" rx="3" />
      <path className={tone("line")} d="M6 23h13M20 8v8M29 40V27h13" />
      <circle className={tone("own")} cx="15" cy="32" r="4" />
      <rect className={tone("green")} x="29" y="13" width="8" height="7" rx="1.500" />
    </>
  );
}
