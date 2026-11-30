import type { ReactElement } from "react";
import { tone } from "./tones.js";

/** A calendar page with a star on it. */
export function SpecialDateSticker(): ReactElement {
  return (
    <>
      <rect x="6" y="9" width="36" height="32" rx="4" />
      <path className={tone("own")} d="M6 13a4 4 0 0 1 4-4h28a4 4 0 0 1 4 4v6H6z" />
      <rect className={tone("pale")} x="13" y="4.500" width="4" height="9" rx="2" />
      <rect className={tone("pale")} x="31" y="4.500" width="4" height="9" rx="2" />
      <path
        className={tone("orange", "thin")}
        d="M24 21.500l2.100 5.400 5.800.4-4.500 3.700 1.500 5.600-4.900-3.100-4.900 3.100 1.500-5.600-4.500-3.700 5.800-.4z"
      />
    </>
  );
}

/** A sign hanging from a nail, with a no-entry bar. */
export function ClosureSticker(): ReactElement {
  return (
    <>
      <path className={tone("line")} d="M24 6.500 11 19M24 6.500 37 19" />
      <circle className={tone("ink")} cx="24" cy="6.500" r="2" />
      <rect className={tone("red")} x="5" y="18" width="38" height="22" rx="4" />
      <rect x="12" y="26" width="24" height="6" rx="3" />
    </>
  );
}

/** A clipboard with two ticked lines. */
export function BookingRulesSticker(): ReactElement {
  return (
    <>
      <rect className={tone("own")} x="9" y="7" width="30" height="35" rx="4" />
      <rect className={tone("thin")} x="13" y="12" width="22" height="26" rx="2" />
      <rect className={tone("pale")} x="17" y="3.500" width="14" height="8" rx="3" />
      <path className={tone("line")} d="M25 22h6.500M25 31h6.500" />
      <path
        className={tone("line", "thin")}
        d="M16.500 22l1.800 1.800 3-3.600M16.500 31l1.800 1.800 3-3.600"
      />
    </>
  );
}
