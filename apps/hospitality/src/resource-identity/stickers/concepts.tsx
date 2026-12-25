import type { ReactElement } from "react";
import { tone } from "./tones.js";

/*
 * Concept stickers (ADR-071): the pages and tools the app names that are not resources. Same
 * language as the resource stickers (ADR-045): 48 grid, thick ink outline, one object a venue
 * would point at. They are painted in the neutral slot, so "own" tones fall back to the neutral
 * paint (tones.module.css) and the colour comes from the neon accents.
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

/** A live landscape tape chart: time header, staggered booking bars, and a red now playhead. */
export function TimelineSticker(): ReactElement {
  return (
    <>
      <rect x="3" y="12" width="42" height="29" rx="3.5" />
      <path
        className={tone("own")}
        d="M3 15.5A3.5 3.5 0 0 1 6.5 12h35A3.5 3.5 0 0 1 45 15.5V19H3z"
      />
      <path className={tone("line", "thin")} d="M17 12v7M31 12v7" />
      <rect className={tone("green", "thin")} x="7" y="21.5" width="16" height="4.8" rx="2.4" />
      <rect className={tone("blue", "thin")} x="15" y="28.2" width="25" height="4.8" rx="2.4" />
      <rect className={tone("orange", "thin")} x="7" y="34.9" width="14" height="4.8" rx="2.4" />
      <path className={tone("line")} d="M29 11.5V41" />
      <path className={tone("red")} d="M22.5 3.5h13l-6.5 9.5z" />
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

/** The close-of-night receipt: a zigzag-edged strip with a total line and rising bars. */
export function NightSticker(): ReactElement {
  return (
    <>
      <path
        className={tone("own")}
        d="M10 4h28v37l-4.670 3.500-4.660-3.500-4.670 3.500-4.670-3.500-4.660 3.500L10 41z"
      />
      <path className={tone("pale")} d="M10 4h28v6H10z" />
      <path className={tone("line", "thin")} d="M14 7h12" />
      <rect className={tone("green", "thin")} x="14" y="28" width="5" height="8" rx="1" />
      <rect className={tone("blue", "thin")} x="21.500" y="22" width="5" height="14" rx="1" />
      <rect className={tone("orange", "thin")} x="29" y="15" width="5" height="21" rx="1" />
    </>
  );
}

/** A menu card with a fork and knife on its cover and a ribbon marking the page. */
export function MenusSticker(): ReactElement {
  return (
    <>
      <path className={tone("red")} d="M30 38v8l3.500-2.500L37 46v-8z" />
      <rect className={tone("own")} x="9" y="4" width="28" height="38" rx="3" />
      <path className={tone("deep")} d="M9 7a3 3 0 0 1 3-3h4v38h-4a3 3 0 0 1-3-3z" />
      <path className={tone("line", "thin")} d="M21.500 11v5a2.500 2.500 0 0 0 5 0v-5M24 11v22" />
      <path className={tone("pale", "thin")} d="M31 11c2.500 1.500 4 5.500 4 10h-4z" />
      <path className={tone("line", "thin")} d="M31 21v12" />
    </>
  );
}

/** A party popper with confetti: the private event a request is about. */
export function EventsSticker(): ReactElement {
  return (
    <>
      <rect
        className={tone("green", "thin")}
        x="20"
        y="4.500"
        width="5.500"
        height="3.500"
        rx="1.700"
      />
      <circle className={tone("blue", "thin")} cx="31" cy="11" r="2.500" />
      <circle className={tone("pink", "thin")} cx="41.500" cy="19" r="2.500" />
      <rect className={tone("purple", "thin")} x="38" y="31" width="4.500" height="4.500" rx="1" />
      <path className={tone("orange")} d="M5 43L13 14l21 21z" />
      <path
        className={tone("line", "thin")}
        d="M8.200 31.400l8.400 8.400M10.600 22.700l14.700 14.700"
      />
      <path className={tone("line")} d="M21 12c3-4 6 1 9-2" />
    </>
  );
}

/** An agentic speech bubble carrying a 4-point spark motif and a small companion spark. */
export function ChatSticker(): ReactElement {
  return (
    <>
      <path
        className={tone("own")}
        d="M11 9h22a7 7 0 0 1 7 7v12a7 7 0 0 1-7 7H19.500l-8 7.500V35H11a7 7 0 0 1-7-7V16a7 7 0 0 1 7-7z"
      />
      <path className={tone("shine")} d="M9.500 17.500a4 4 0 0 1 3.500-4" />
      <path
        className={tone("orange", "thin")}
        d="M22 12.500Q23.800 20.200 31.500 22Q23.800 23.800 22 31.500Q20.200 23.800 12.500 22Q20.200 20.200 22 12.500z"
      />
      <path
        className={tone("orange", "thin")}
        d="M39 4.500Q40.100 8.400 44 9.500Q40.100 10.600 39 14.500Q37.900 10.600 34 9.500Q37.900 8.400 39 4.500z"
      />
    </>
  );
}

/** A name badge on a clip: a head and shoulders and three lines of text. */
export function ProfileSticker(): ReactElement {
  return (
    <>
      <rect className={tone("own")} x="6" y="10" width="36" height="31" rx="4" />
      <rect className={tone("deep")} x="19" y="4.500" width="10" height="8" rx="2.500" />
      <circle className={tone("pale")} cx="17" cy="23" r="5" />
      <path className={tone("pale")} d="M9 36a8 8 0 0 1 16 0z" />
      <path className={tone("line", "thin")} d="M29 21h8M29 26h8M29 31h5" />
    </>
  );
}

/** A mixing desk: three faders on their slots, each knob a different colour. */
export function SettingsSticker(): ReactElement {
  return (
    <>
      <rect className={tone("own")} x="4" y="9" width="40" height="30" rx="4" />
      <path className={tone("line", "thin")} d="M14 14v20M24 14v20M34 14v20" />
      <rect className={tone("orange", "thin")} x="10.500" y="17" width="7" height="5" rx="2" />
      <rect className={tone("green", "thin")} x="20.500" y="27" width="7" height="5" rx="2" />
      <rect className={tone("blue", "thin")} x="30.500" y="21" width="7" height="5" rx="2" />
    </>
  );
}

/** An open glossary with a bookmark ribbon and a line of text on each page. */
export function TerminologySticker(): ReactElement {
  return (
    <>
      <path
        className={tone("own")}
        d="M2.500 13v28c7-1 15 0 21.500 3.500 6.500-3.500 14.500-4.500 21.500-3.500V13z"
      />
      <path className={tone("pale")} d="M24 13c-4-3-11-4-18-3v28c7-1 14 0 18 3z" />
      <path d="M24 13c4-3 11-4 18-3v28c-7-1-14 0-18 3z" />
      <path className={tone("line", "thin")} d="M9 16c3 0 6 .5 10 2M9 21c3 0 6 .5 10 2" />
      <path className={tone("line", "thin")} d="M29 18c4-1.500 7-2 10-2M29 23c4-1.500 7-2 10-2" />
      <path className={tone("red")} d="M31 4v13l3-2.500 3 2.500V4z" />
    </>
  );
}

/** A master key whose bow holds a person: the people who may sign in. */
export function UsersSticker(): ReactElement {
  return (
    <>
      <rect className={tone("deep")} x="34" y="27" width="4" height="7" rx="1" />
      <rect className={tone("deep")} x="40" y="27" width="4" height="5" rx="1" />
      <rect className={tone("orange")} x="23" y="21" width="21" height="6" rx="3" />
      <circle className={tone("own")} cx="14" cy="24" r="10" />
      <circle cx="14" cy="21" r="3" />
      <path d="M8.500 31a5.500 5.500 0 0 1 11 0z" />
    </>
  );
}

/** A live pulse log card: a heartbeat trace across stacked entries for venue-group activity. */
export function ActivitySticker(): ReactElement {
  return (
    <>
      <rect x="6" y="7" width="36" height="34" rx="4" />
      <path className={tone("green", "thin")} d="M11 21h6l3.5-6.5L25 27l3.5-9 3 3H37" />
      <path className={tone("blue", "thin")} d="M12 31h14" />
      <path className={tone("line", "thin")} d="M12 36h24" />
    </>
  );
}
