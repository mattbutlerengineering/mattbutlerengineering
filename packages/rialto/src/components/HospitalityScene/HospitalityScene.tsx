import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type HTMLAttributes,
} from "react";
import { useMotionPreset } from "../../providers/useMotionPreset";
import { cn } from "../../utils/class-composer";
import styles from "./HospitalityScene.module.css";

/** Supported low-fidelity hospitality animation scenes. */
export const HOSPITALITY_SCENES = ["door", "chair", "candle", "pour", "cloche"] as const;

/** Name of a low-fidelity hospitality animation scene. */
export type HospitalitySceneName = (typeof HOSPITALITY_SCENES)[number];

/**
 * Low-fidelity vector vignette depicting a classic act of hospitality —
 * holding the door open, pulling out a chair, lighting a table candle,
 * pouring a glass, or lifting a cloche. Designed for guest-facing welcomes,
 * waits, and confirmation moments using Rialto tokens and compositor-only
 * transforms and opacity.
 *
 * Renders as a single `role="img"` — the drawing is decorative and assistive
 * tech hears only the required `aria-label`. Automatically pauses when
 * offscreen (via `IntersectionObserver`) and supports an explicit `paused`
 * prop for WCAG 2.2.2 compliance. Under reduced motion each scene rests in
 * its clearest still hospitality pose.
 *
 * @example
 * <HospitalityScene scene="door" aria-label="Welcoming you inside" />
 * <HospitalityScene scene="cloche" aria-label="Your reservation is ready" loop={false} />
 */
export interface HospitalitySceneProps extends Omit<HTMLAttributes<HTMLDivElement>, "aria-label"> {
  /** Accessible name — required because the component renders as role="img". */
  "aria-label": string;
  /** Which hospitality action vignette to render. */
  scene: HospitalitySceneName;
  /** Vignette size preset (`sm` = 3rem, `md` = 5rem, `lg` = 7.5rem). @default "md" */
  size?: "sm" | "md" | "lg";
  /** Repeat continuously when true, or play once and hold the final pose. @default true */
  loop?: boolean;
  /** Pause animation playback on demand (WCAG 2.2.2). @default false */
  paused?: boolean;
}

const SIZE_CLASS = {
  sm: styles.sizeSm,
  md: styles.sizeMd,
  lg: styles.sizeLg,
} as const;

function DoorScene() {
  return (
    <g>
      <line className={styles.ground} x1="6" y1="54" x2="58" y2="54" />
      <g className={styles.doorLight}>
        <polygon className={styles.lightBeamOuter} points="16,14 34,14 48,54 16,54" />
        <polygon className={styles.lightBeamInner} points="16,22 28,22 39,54 16,54" />
      </g>
      <rect className={styles.doorOpening} x="16" y="14" width="18" height="40" rx="1" />
      <g className={styles.doorLeaf}>
        <rect className={styles.doorPanel} x="16" y="14" width="18" height="40" rx="1" />
        <rect className={styles.doorInset} x="20" y="20" width="10" height="12" rx="0.5" />
        <rect className={styles.doorInset} x="20" y="37" width="10" height="11" rx="0.5" />
        <circle className={styles.doorHandle} cx="30.5" cy="34.5" r="1.4" />
      </g>
      <path className={styles.strokeStrong} d="M16 54 V14 H34 V54" fill="none" />
      <circle className={styles.inkFill} cx="47" cy="23" r="3.6" />
      <path className={styles.figureBody} d="M43.5 54 V35 A3.5 3.5 0 0 1 50.5 35 V54 Z" />
      <g className={styles.hostArm}>
        <path className={styles.strokeStrong} d="M43.5 33 L37 36 L33 32.5" fill="none" />
      </g>
    </g>
  );
}

function ChairScene() {
  return (
    <g>
      <line className={styles.ground} x1="6" y1="54" x2="58" y2="54" />
      <circle className={styles.tableGlint} cx="27" cy="28" r="5" />
      <rect className={styles.surfaceFill} x="9" y="34" width="24" height="3" rx="1" />
      <path className={styles.strokeStrong} d="M21 37 V54 M15 54 H27" fill="none" />
      <line className={styles.strokeMuted} x1="13" y1="31.5" x2="21" y2="31.5" />
      <path
        className={styles.strokeMuted}
        d="M27 34 V30 M25.2 30 H28.8 L28.2 26 H25.8 Z"
        fill="none"
      />
      <g className={styles.chair}>
        <path className={styles.strokeStrong} d="M47 21 L45 39 L45 54" fill="none" />
        <rect className={styles.surfaceFill} x="33" y="39" width="13" height="3" rx="0.8" />
        <line className={styles.strokeStrong} x1="35" y1="42" x2="35" y2="54" />
        <line className={styles.strokeMuted} x1="46.3" y1="26" x2="45.8" y2="31" />
      </g>
    </g>
  );
}

function CandleScene() {
  return (
    <g>
      <line className={styles.ground} x1="8" y1="54" x2="56" y2="54" />
      <g className={styles.candleHalo}>
        <circle className={styles.haloOuter} cx="32" cy="22" r="18" />
        <circle className={styles.haloInner} cx="32" cy="22" r="10" />
      </g>
      <path className={styles.strokeStrong} d="M20 52 Q32 55 44 52" fill="none" />
      <rect className={styles.surfaceFill} x="24" y="48" width="16" height="4" rx="1.5" />
      <rect className={styles.surfaceFill} x="27" y="31" width="10" height="17" rx="1.5" />
      <path
        className={styles.strokeMuted}
        d="M29.5 31 V36 Q29.5 37.5 31 37.5 Q32 37.5 32 35"
        fill="none"
      />
      <line className={styles.strokeStrong} x1="32" y1="31" x2="32" y2="27" />
      <g className={styles.flame}>
        <path
          className={styles.flameOuter}
          d="M32 17 C36 21.5 36 27 32 27.5 C28 27 28 21.5 32 17 Z"
        />
        <path
          className={styles.flameCore}
          d="M32 21 C34 23.2 34 26.5 32 27 C30 26.5 30 23.2 32 21 Z"
        />
      </g>
      <g className={styles.spark}>
        <line className={styles.sparkLine} x1="38" y1="21" x2="41.5" y2="17.5" />
        <line className={styles.sparkLine} x1="39.5" y1="26" x2="43.5" y2="26" />
        <line className={styles.sparkLine} x1="25.5" y1="20.5" x2="22" y2="17" />
      </g>
      <g className={styles.match}>
        <line className={styles.strokeStrong} x1="33" y1="25.5" x2="51" y2="14.5" />
        <circle className={styles.matchTip} cx="33" cy="25.5" r="1.8" />
      </g>
    </g>
  );
}

function PourScene() {
  const clipId = useId();

  return (
    <g>
      <defs>
        <clipPath id={clipId}>
          <path d="M17.5 29 C17.5 38.5 21 42.5 24 42.5 C27 42.5 30.5 38.5 30.5 29 Z" />
        </clipPath>
      </defs>
      <line className={styles.ground} x1="8" y1="56" x2="56" y2="56" />
      <g clipPath={`url(#${clipId})`}>
        <rect className={styles.wineLevel} x="15" y="28" width="18" height="17" />
      </g>
      <line className={styles.pourStream} x1="24" y1="19" x2="24" y2="41" />
      <path
        className={styles.strokeStrong}
        d="M17 27 H31 V29 C31 39 27 43 24 43 C21 43 17 39 17 29 Z"
        fill="none"
      />
      <line className={styles.strokeStrong} x1="24" y1="43" x2="24" y2="56" />
      <line className={styles.strokeStrong} x1="18" y1="56" x2="30" y2="56" />
      <g className={styles.bottle}>
        <path
          className={styles.bottleBody}
          d="M36 42 V24 C36 19 38.2 17 38.2 13 V6 H41.8 V13 C41.8 17 44 19 44 24 V42 A1.5 1.5 0 0 1 42.5 43.5 H37.5 A1.5 1.5 0 0 1 36 42 Z"
        />
        <rect className={styles.bottleLabel} x="36.6" y="27" width="6.8" height="8" rx="0.5" />
        <line className={styles.strokeStrong} x1="37.4" y1="6.5" x2="42.6" y2="6.5" />
      </g>
    </g>
  );
}

function ClocheScene() {
  return (
    <g>
      <line className={styles.ground} x1="8" y1="54" x2="56" y2="54" />
      <path
        className={styles.steamLeft}
        d="M27 42 C24 38 30 34 27 29 C24.5 25 28 22 27 19"
        fill="none"
      />
      <path
        className={styles.steamRight}
        d="M37 42 C40 37.5 34 33.5 37 28.5 C39.5 24.5 36 21.5 37 18"
        fill="none"
      />
      <path className={styles.dishFill} d="M22 48 Q32 40.5 42 48 Z" />
      <path className={styles.surfaceFill} d="M12 48 H52 C49 52 43 54 32 54 C21 54 15 52 12 48 Z" />
      <g className={styles.cloche}>
        <circle className={styles.inkFill} cx="32" cy="26.5" r="2.2" />
        <path className={styles.clocheDome} d="M15 47 A17 17 0 0 1 49 47 Z" />
        <rect className={styles.surfaceFill} x="13" y="46" width="38" height="2.6" rx="1.3" />
        <path className={styles.domeGlint} d="M22 40 A11 11 0 0 1 28 33" fill="none" />
      </g>
    </g>
  );
}

const SCENE_RENDERERS = {
  door: DoorScene,
  chair: ChairScene,
  candle: CandleScene,
  pour: PourScene,
  cloche: ClocheScene,
} as const;

export const HospitalityScene = forwardRef<HTMLDivElement, HospitalitySceneProps>(
  ({ scene, size = "md", loop = true, paused = false, className, ...rest }, ref) => {
    const { reduced } = useMotionPreset();
    const localRef = useRef<HTMLDivElement | null>(null);
    const [inView, setInView] = useState(true);

    const setRef = useCallback(
      (node: HTMLDivElement | null) => {
        localRef.current = node;
        if (typeof ref === "function") {
          ref(node);
        } else if (ref) {
          ref.current = node;
        }
      },
      [ref]
    );

    useEffect(() => {
      const node = localRef.current;
      if (!node || typeof IntersectionObserver === "undefined") {
        return undefined;
      }

      const observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry) {
            setInView(entry.isIntersecting);
          }
        },
        { threshold: 0.05 }
      );
      observer.observe(node);
      return () => observer.disconnect();
    }, []);

    const isPaused = paused || !inView;
    const Scene = SCENE_RENDERERS[scene];

    return (
      <div
        ref={setRef}
        role="img"
        data-scene={scene}
        data-loop={loop}
        data-paused={isPaused}
        data-reduced-motion={reduced}
        className={cn(
          styles.hospitalityScene,
          SIZE_CLASS[size],
          !loop && styles.once,
          isPaused && styles.paused,
          reduced && styles.reduced,
          className
        )}
        {...rest}
      >
        <svg className={styles.drawing} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
          <Scene />
        </svg>
      </div>
    );
  }
);

HospitalityScene.displayName = "HospitalityScene";
