import type { ReactElement } from "react";
import { tone } from "./tones.js";

/** The availability tape chart with a stopwatch on it: waiting for a bar to open up. */
export function WaitlistSticker(): ReactElement {
  return (
    <>
      <rect x="5" y="7" width="38" height="35" rx="4" />
      <path className={tone("own")} d="M5 11a4 4 0 0 1 4-4h30a4 4 0 0 1 4 4v5H5z" />
      <path className={tone("line", "thin")} d="M17.500 7v9M30.500 7v9" />
      <rect className={tone("green", "thin")} x="9" y="19.500" width="15" height="5" rx="2.500" />
      <rect className={tone("blue", "thin")} x="13" y="26.500" width="11" height="5" rx="2.500" />
      <rect className={tone("orange", "thin")} x="9" y="33.500" width="10" height="5" rx="2.500" />
      <rect className={tone("orange", "thin")} x="33.500" y="20.500" width="4" height="5" rx="1" />
      <circle className={tone("own")} cx="35.500" cy="34" r="9.500" />
      <circle className={tone("thin")} cx="35.500" cy="34" r="6" />
      <path className={tone("line", "thin")} d="M35.500 30.200V34l2.600 1.700" />
    </>
  );
}

/** A banknote held under a padlock: money the booking requires. */
export function DepositSticker(): ReactElement {
  return (
    <>
      <rect className={tone("green")} x="4" y="7" width="40" height="24" rx="3" />
      <rect
        className={tone("line", "thin")}
        x="8.500"
        y="11.500"
        width="31"
        height="15"
        rx="1.500"
      />
      <circle className={tone("thin")} cx="17" cy="19" r="4.500" />
      <path className={tone("line")} d="M30 29v-4a4.500 4.500 0 0 1 9 0v4" />
      <rect className={tone("orange")} x="26" y="28" width="17" height="14" rx="3" />
      <circle className={tone("ink", "bare")} cx="34.500" cy="34" r="2" />
      <path className={tone("line", "thin")} d="M34.500 34.500v3" />
    </>
  );
}

/** An empty armchair with a cross on it. */
export function NoShowSticker(): ReactElement {
  return (
    <>
      <rect className={tone("deep")} x="10" y="36" width="5" height="6.500" rx="1.500" />
      <rect className={tone("deep")} x="29" y="36" width="5" height="6.500" rx="1.500" />
      <path className={tone("own")} d="M11 28V18a6 6 0 0 1 6-6h10a6 6 0 0 1 6 6v10z" />
      <rect className={tone("pale")} x="11" y="26" width="22" height="11" rx="2" />
      <rect className={tone("own")} x="4.500" y="22" width="8.500" height="16" rx="4.250" />
      <rect className={tone("own")} x="31" y="22" width="8.500" height="16" rx="4.250" />
      <circle className={tone("red")} cx="37" cy="11.500" r="8" />
      <path className={tone("shine")} d="M34 8.500l6 6M40 8.500l-6 6" />
    </>
  );
}
