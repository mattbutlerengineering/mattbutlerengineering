import type { CSSProperties, ReactElement } from "react";
import { STAGE_H, STAGE_LIGHT, STAGE_W, cutEdgePath, scallopPath } from "./tour-art.js";
import type { StageId } from "./tour-script.js";
import styles from "./tour.module.css";

/** The one paper-grain filter for a tour. Render it once, inside an `<svg>`. */
export function TourGrain({ id }: { readonly id: string }): ReactElement {
  return (
    <defs>
      <filter id={id} x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n" />
        <feColorMatrix in="n" type="saturate" values="0" result="g" />
        <feBlend in="SourceGraphic" in2="g" mode="multiply" result="b" />
        <feComposite in="b" in2="SourceGraphic" operator="in" />
      </filter>
    </defs>
  );
}

interface PlaneProps {
  readonly d: string;
  readonly fill: string;
  readonly grainId: string;
  readonly casts: boolean;
  readonly name: string;
  readonly children?: ReactElement | readonly ReactElement[];
}

/** One card layer: soft shadow on the plane behind, then the grained paper. */
function Plane({ d, fill, grainId, casts, name, children }: PlaneProps): ReactElement {
  return (
    <g data-plane={name} {...(casts ? { "data-shadow": "" } : {})}>
      {casts && (
        <>
          <path d={d} className={styles.shadow} transform="translate(5 7)" opacity="0.18" />
          <path d={d} className={styles.shadow} transform="translate(3 4)" opacity="0.28" />
        </>
      )}
      <path d={d} fill={fill} filter={`url(#${grainId})`} />
      {children}
    </g>
  );
}

type Angles = Readonly<Record<"shoulder" | "elbow" | "knee", number>>;

function pose(angles: Angles): CSSProperties {
  return {
    "--shoulder-angle": `${angles.shoulder}deg`,
    "--elbow-angle": `${angles.elbow}deg`,
    "--knee-angle": `${angles.knee}deg`,
  } as CSSProperties;
}

/** A jointed cutout figure: pins at shoulder, elbow and knee; limbs turn on CSS properties. */
function Puppet({ who, x, angles }: { who: "host" | "guest"; x: number; angles: Angles }) {
  const body = who === "host" ? "var(--rialto-accent)" : "var(--rialto-success)";
  const limb = "var(--rialto-surface-elevated)";
  return (
    <g data-puppet={who} transform={`translate(${x} 150)`} style={pose(angles)}>
      <circle cx="0" cy="-16" r="11" fill={limb} />
      <rect x="-12" y="-4" width="24" height="42" rx="5" fill={body} />
      <g transform="translate(-12 2)">
        <g data-limb="arm" className={styles.shoulder}>
          <rect x="-4" y="0" width="8" height="22" rx="4" fill={limb} />
          <g transform="translate(0 20)">
            <g data-limb="forearm" className={styles.elbow}>
              <rect x="-3.5" y="0" width="7" height="20" rx="3.5" fill={limb} />
              <circle data-pin="elbow" r="2.5" className={styles.pin} />
            </g>
          </g>
          <circle data-pin="shoulder" r="2.5" className={styles.pin} />
        </g>
      </g>
      <g transform="translate(-6 36)">
        <g data-limb="leg" className={styles.knee}>
          <rect x="-5" y="0" width="10" height="28" rx="4" fill={limb} />
          <circle data-pin="knee" cy="26" r="2.5" className={styles.pin} />
        </g>
      </g>
    </g>
  );
}

const REST: Angles = { shoulder: 8, elbow: -12, knee: 2 };
const REACH: Angles = { shoulder: -35, elbow: -20, knee: 0 };

/** Which figures stand on each stage: the host throughout, the guest from the booking on. */
const GUEST_FROM: readonly StageId[] = ["booking", "visit", "receipt"];

/** The stage's one hung or standing prop, drawn on the subject plane. */
function Prop({ stage }: { stage: StageId }): ReactElement {
  const paper = "var(--rialto-surface-elevated)";
  const ink = "var(--rialto-border-strong)";
  switch (stage) {
    case "setup":
      return <rect x="300" y="120" width="60" height="38" rx="3" fill={paper} stroke={ink} />;
    case "hours":
      return (
        <g>
          <line x1="330" y1="40" x2="330" y2="100" stroke={ink} />
          <circle cx="330" cy="116" r="16" fill={paper} stroke={ink} />
        </g>
      );
    case "booking":
      return <rect x="290" y="130" width="40" height="30" rx="3" fill={paper} stroke={ink} />;
    case "visit":
      return <path d="M290 160 L310 128 L330 160 Z" fill={paper} stroke={ink} />;
    case "receipt":
      return <rect x="300" y="110" width="34" height="56" rx="2" fill={paper} stroke={ink} />;
  }
}

interface TourStageProps {
  readonly stage: StageId;
  /** Id of the tour's shared grain filter (see `TourGrain`). */
  readonly grainId: string;
}

/** One stage at rest in layered cutout. The art is `aria-hidden`; captions carry the meaning. */
export function TourStage({ stage, grainId }: TourStageProps): ReactElement {
  const light = STAGE_LIGHT[stage];
  const style = { "--tour-tint": light.tint, "--tour-shadow": light.shadow } as CSSProperties;
  const guest = GUEST_FROM.includes(stage);
  const plane = (name: string, d: string, fill: string, casts: boolean, kids?: ReactElement) => (
    <Plane key={name} name={name} d={d} fill={fill} grainId={grainId} casts={casts}>
      {kids}
    </Plane>
  );
  return (
    <svg
      data-stage={stage}
      aria-hidden="true"
      focusable="false"
      viewBox={`0 0 ${STAGE_W} ${STAGE_H}`}
      className={styles.stage}
      style={style}
    >
      {plane(
        "backdrop",
        cutEdgePath(`${stage}:back`, STAGE_W, STAGE_H, 0),
        "var(--rialto-surface-deep)",
        false
      )}
      {plane(
        "far",
        scallopPath(`${stage}:far`, STAGE_W, STAGE_H, 120, 6),
        "var(--rialto-surface-recessed)",
        true
      )}
      {plane(
        "mid",
        cutEdgePath(`${stage}:mid`, STAGE_W, STAGE_H, 170),
        "var(--rialto-surface-tinted)",
        true
      )}
      {plane(
        "subject",
        cutEdgePath(`${stage}:subject`, STAGE_W, STAGE_H, 205),
        "var(--rialto-surface)",
        true,
        <g>
          <Prop stage={stage} />
          <Puppet who="host" x={150} angles={REST} />
          {guest && <Puppet who="guest" x={230} angles={REACH} />}
        </g>
      )}
      {plane(
        "foreground",
        scallopPath(`${stage}:fore`, STAGE_W, STAGE_H, 270, 10),
        "var(--rialto-surface-velvet)",
        true
      )}
      <rect width={STAGE_W} height={STAGE_H} className={styles.tint} />
    </svg>
  );
}
