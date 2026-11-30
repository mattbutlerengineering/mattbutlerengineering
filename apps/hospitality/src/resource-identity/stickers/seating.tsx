import type { ReactElement } from "react";
import { tone } from "./tones.js";

/** A room from above with one part of it picked out, tables and all. */
export function SectionSticker(): ReactElement {
  return (
    <>
      <rect x="5" y="6" width="38" height="36" rx="3" />
      <circle className={tone("pale", "thin")} cx="14" cy="16" r="3.800" />
      <rect className={tone("pale", "thin")} x="10" y="27.500" width="8" height="8" rx="1.500" />
      <path className={tone("own")} d="M24 6h16a3 3 0 0 1 3 3v30a3 3 0 0 1-3 3H24z" />
      <circle className={tone("thin")} cx="33.500" cy="16" r="4.200" />
      <circle className={tone("thin")} cx="33.500" cy="32" r="4.200" />
    </>
  );
}

/** A round table from above with four chairs. */
export function TableSticker(): ReactElement {
  return (
    <>
      <rect className={tone("purple")} x="17" y="4.500" width="14" height="7" rx="3.500" />
      <rect className={tone("purple")} x="17" y="36.500" width="14" height="7" rx="3.500" />
      <rect className={tone("purple")} x="4.500" y="17" width="7" height="14" rx="3.500" />
      <rect className={tone("purple")} x="36.500" y="17" width="7" height="14" rx="3.500" />
      <circle className={tone("own")} cx="24" cy="24" r="11" />
      <circle className={tone("thin")} cx="24" cy="24" r="4.500" />
    </>
  );
}

/** Three people: one in front, two behind, each head sitting on its shoulders. */
export function PartySizeSticker(): ReactElement {
  return (
    <>
      <path className={tone("blue")} d="M4 38c0-8 3-14 7-14s7 6 7 14z" />
      <circle className={tone("pale")} cx="11" cy="19.500" r="5" />
      <path className={tone("green")} d="M30 38c0-8 3-14 7-14s7 6 7 14z" />
      <circle className={tone("pale")} cx="37" cy="19.500" r="5" />
      <path
        className={tone("own")}
        d="M10.500 42c0-10.500 6-18 13.500-18s13.500 7.500 13.500 18z"
      />
      <circle className={tone("pale")} cx="24" cy="17.500" r="7.500" />
    </>
  );
}
