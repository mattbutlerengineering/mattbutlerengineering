import type { ReactElement } from "react";
import { tone } from "./tones.js";

/** A plain clock. */
export function RegularHoursSticker(): ReactElement {
  return (
    <>
      <circle className={tone("own")} cx="24" cy="24" r="18" />
      <circle className={tone("thin")} cx="24" cy="24" r="12.500" />
      <path className={tone("line")} d="M24 16.500V24l5.500 3.200" />
    </>
  );
}

/** A clock with a sun on its shoulder: hours that follow the season. */
export function SeasonalHoursSticker(): ReactElement {
  return (
    <>
      <circle className={tone("own")} cx="21" cy="27" r="15.500" />
      <circle className={tone("thin")} cx="21" cy="27" r="10.500" />
      <path className={tone("line")} d="M21 20.500V27l4.800 2.800" />
      <path
        className={tone("line")}
        d="M37 4.200V2.500M37 17.800v1.700M43.800 11h1.700M30.200 11h-1.700M41.800 6.200 43 5M32.200 6.200 31 5M41.800 15.800 43 17M32.200 15.800 31 17"
      />
      <circle className={tone("orange")} cx="37" cy="11" r="5" />
    </>
  );
}

/** A clock with a sparkle on its shoulder. */
export function SpecialHoursSticker(): ReactElement {
  return (
    <>
      <circle className={tone("own")} cx="21" cy="27" r="15.500" />
      <circle className={tone("thin")} cx="21" cy="27" r="10.500" />
      <path className={tone("line")} d="M21 20.500V27l4.800 2.800" />
      <path
        className={tone("orange")}
        d="M36.500 3l2.400 6.100 6.100 2.400-6.100 2.400-2.400 6.100-2.400-6.100-6.100-2.400 6.100-2.400z"
      />
    </>
  );
}
