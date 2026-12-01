import type { ReactElement } from "react";
import { tone } from "./tones.js";

/** A cloche on a plate. */
export function ServiceSticker(): ReactElement {
  return (
    <>
      <circle className={tone("pale")} cx="24" cy="12" r="3.600" />
      <path className={tone("own")} d="M7 34a17 17 0 0 1 34 0z" />
      <path className={tone("shine")} d="M13.500 28a11 11 0 0 1 6-7.500" />
      <rect x="3.500" y="33.500" width="41" height="6.500" rx="3.250" />
    </>
  );
}

/** A tape chart: a time header over rows of booked bars with open gaps between them. */
export function AvailabilitySticker(): ReactElement {
  return (
    <>
      <rect x="5" y="7" width="38" height="35" rx="4" />
      <path className={tone("own")} d="M5 11a4 4 0 0 1 4-4h30a4 4 0 0 1 4 4v5H5z" />
      <path className={tone("line", "thin")} d="M17.500 7v9M30.500 7v9" />
      <rect className={tone("green", "thin")} x="9" y="19.500" width="17" height="5" rx="2.500" />
      <rect className={tone("blue", "thin")} x="18" y="26.500" width="21" height="5" rx="2.500" />
      <rect className={tone("orange", "thin")} x="9" y="33.500" width="10" height="5" rx="2.500" />
      <rect className={tone("green", "thin")} x="24" y="33.500" width="13" height="5" rx="2.500" />
    </>
  );
}

/** A window with one button and a pointer on it. */
export function BookingWidgetSticker(): ReactElement {
  return (
    <>
      <rect x="4.500" y="7" width="39" height="32" rx="4" />
      <path className={tone("own")} d="M4.500 11a4 4 0 0 1 4-4h31a4 4 0 0 1 4 4v5.500h-39z" />
      <circle className={tone("ink", "bare")} cx="10.500" cy="11.800" r="1.500" />
      <circle className={tone("ink", "bare")} cx="15.500" cy="11.800" r="1.500" />
      <rect className={tone("blue")} x="10.500" y="22.500" width="23" height="9.500" rx="4.750" />
      <path className={tone("thin")} d="M29 27l12.500 5-5.300 2-2 5.300z" />
    </>
  );
}
