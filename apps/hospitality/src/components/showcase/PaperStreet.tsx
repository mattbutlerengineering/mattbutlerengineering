import { useMemo, type CSSProperties } from "react";
import { buildPaperStreet, VIEW_BOX, type PaperShape } from "./paper-street.js";
import { useInViewPlayback } from "./useInViewPlayback.js";
import styles from "./paper-street.module.css";

interface PaperStreetProps {
  /** True when the page's sky is dark: windows, lamp and neon come on. */
  lit: boolean;
}

function Shape({ shape }: { shape: PaperShape }) {
  const { tag: Tag, attrs, tone, stroked, motion, origin, phase, children } = shape;
  const className = [tone ? styles[tone] : "", stroked ? styles.stroke : ""]
    .filter(Boolean)
    .join(" ");
  const style = {
    ...(origin ? { transformOrigin: `${origin[0]}px ${origin[1]}px` } : {}),
    ...(phase !== undefined ? { "--phase": phase } : {}),
  } as CSSProperties;
  return (
    <Tag {...attrs} className={className || undefined} data-motion={motion} style={style}>
      {children?.map((child, i) => (
        <Shape key={i} shape={child} />
      ))}
    </Tag>
  );
}

/**
 * The showcase hero's backdrop: a restaurant street cut from paper. Pure
 * decoration, so it is hidden from assistive tech and carries no text. Its
 * motion is token-timed and ends by itself within 5s (ADR-058).
 */
export function PaperStreet({ lit }: PaperStreetProps) {
  const layers = useMemo(() => buildPaperStreet(), []);
  const { ref, playing } = useInViewPlayback<HTMLDivElement>();
  return (
    <div
      ref={ref}
      data-playing={playing ? "" : undefined}
      className={styles.paperStreet}
      aria-hidden="true"
      data-testid="paper-street"
      data-lit={lit ? "" : undefined}
    >
      {layers.map((layer, i) => (
        <svg
          key={layer.depth}
          className={styles.layer}
          style={{ "--i": i } as CSSProperties}
          viewBox={VIEW_BOX}
          preserveAspectRatio="xMidYMax slice"
          focusable="false"
        >
          {layer.shapes.map((shape, j) => (
            <Shape key={j} shape={shape} />
          ))}
        </svg>
      ))}
    </div>
  );
}
