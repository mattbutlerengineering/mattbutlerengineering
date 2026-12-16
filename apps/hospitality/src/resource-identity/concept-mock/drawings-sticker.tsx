import type { ReactElement } from "react";
import { tone } from "../stickers/index.js";

/*
 * Direction A, "sticker object": ADR-045's current language carried over to concepts. Thick ink
 * outline, several token colours, an object a venue would point at. The container is the
 * object's own silhouette, the colour model is multi-colour, the rendering is outline plus fill.
 */

/** A stats board on an easel: a pie, two bars and legs that give the silhouette its own shape. */
export function DashboardSticker(): ReactElement {
  return (
    <>
      <path className={tone("line")} d="M16 31l-5 13M32 31l5 13M24 31v10" />
      <rect x="5.500" y="4.500" width="37" height="27" rx="3.500" />
      <circle className={tone("blue")} cx="17" cy="18" r="8" />
      <path className={tone("orange", "thin")} d="M17 18V10a8 8 0 0 1 8 8z" />
      <rect className={tone("green", "thin")} x="29" y="20" width="4.500" height="7.500" rx="1" />
      <rect
        className={tone("own", "thin")}
        x="35.500"
        y="13"
        width="4.500"
        height="14.500"
        rx="1"
      />
    </>
  );
}

/** The Service cloche with a moon at top right: ADR-045 rule 9, a variant shares its base. */
export function BriefingSticker(): ReactElement {
  return (
    <>
      <circle className={tone("pale")} cx="20" cy="14" r="3.400" />
      <path className={tone("own")} d="M4 35a16 16 0 0 1 32 0z" />
      <path className={tone("shine")} d="M10 29a11 11 0 0 1 5.500-7.500" />
      <rect x="2" y="34" width="36" height="6.500" rx="3.250" />
      <path
        className={tone("orange")}
        d="M40 3.500a7.500 7.500 0 1 0 5.500 11.500 6.200 6.200 0 0 1-5.500-11.500z"
      />
    </>
  );
}

/** A ruler strip with booking bars above and below it and a red pennant marking now. */
export function TimelineSticker(): ReactElement {
  return (
    <>
      <rect className={tone("green", "thin")} x="5" y="8" width="14" height="6.500" rx="3.250" />
      <rect className={tone("blue", "thin")} x="22" y="8" width="9" height="6.500" rx="3.250" />
      <rect x="3.500" y="17.500" width="41" height="14" rx="3" />
      <path
        className={tone("line", "thin")}
        d="M9 17.500v6M15 17.500v4M21 17.500v6M27 17.500v4M33 17.500v6M39 17.500v4"
      />
      <rect className={tone("orange", "thin")} x="8" y="35" width="11" height="6.500" rx="3.250" />
      <path className={tone("line")} d="M33 5v37" />
      <path className={tone("red")} d="M33 5l9 4-9 4z" />
    </>
  );
}

/** A lectern with a pad of bookings on its slope and the arrivals bell on top. */
export function HostSticker(): ReactElement {
  return (
    <>
      <rect className={tone("deep")} x="12" y="38.500" width="24" height="5" rx="2.500" />
      <rect className={tone("own")} x="19.500" y="25" width="9" height="14" rx="1.500" />
      <path className={tone("own")} d="M5.500 17h37l-4 10h-29z" />
      <rect className={tone("pale", "thin")} x="14.500" y="19.500" width="19" height="4" rx="1" />
      <path className={tone("orange")} d="M17 17a7 7 0 0 1 14 0z" />
      <circle className={tone("deep", "thin")} cx="24" cy="7.500" r="1.800" />
    </>
  );
}
