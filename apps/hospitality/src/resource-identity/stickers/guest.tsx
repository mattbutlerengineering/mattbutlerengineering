import type { ReactElement } from "react";
import { tone } from "./tones.js";

/** One person, head and shoulders. */
export function GuestSticker(): ReactElement {
  return (
    <>
      <path className={tone("own")} d="M7 42c0-9.500 7.500-15 17-15s17 5.500 17 15z" />
      <circle className={tone("pale")} cx="24" cy="15.500" r="9.500" />
    </>
  );
}

/** The availability tape chart with a tick on it: one bar on the chart is now booked. */
export function ReservationSticker(): ReactElement {
  return (
    <>
      <rect x="5" y="7" width="38" height="35" rx="4" />
      <path className={tone("own")} d="M5 11a4 4 0 0 1 4-4h30a4 4 0 0 1 4 4v5H5z" />
      <path className={tone("line", "thin")} d="M17.500 7v9M30.500 7v9" />
      <rect className={tone("green", "thin")} x="9" y="19.500" width="17" height="5" rx="2.500" />
      <rect className={tone("blue", "thin")} x="18" y="26.500" width="21" height="5" rx="2.500" />
      <rect className={tone("orange", "thin")} x="9" y="33.500" width="10" height="5" rx="2.500" />
      <circle className={tone("green")} cx="35.500" cy="34.500" r="9" />
      <path className={tone("shine")} d="M31 34.500l3.200 3.200 5.800-6.400" />
    </>
  );
}

/** A trainer: someone who came in off the street. */
export function WalkInSticker(): ReactElement {
  return (
    <>
      <path
        className={tone("own")}
        d="M6 33V16.500A2.500 2.500 0 0 1 8.500 14h5c1.300 0 2.200.800 2.700 2 1.600 4 4.600 6.200 9.800 7.700l9.500 2.800c3.800 1.100 6.500 3.500 6.500 6.500z"
      />
      <rect x="4.500" y="32" width="39" height="7" rx="3.500" />
      <path className={tone("line", "thin")} d="M20 20.500l-3 3.400M24.800 22.800l-2.600 3.500" />
    </>
  );
}
