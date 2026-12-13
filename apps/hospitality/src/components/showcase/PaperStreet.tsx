import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { buildPaperStreet, VIEW_BOX, type PaperShape } from "./paper-street.js";
import styles from "./paper-street.module.css";

interface PaperStreetProps {
  /** True when the page's sky is dark: windows, lamp and neon come on. */
  lit: boolean;
}

function Shape({ shape }: { shape: PaperShape }) {
  const { tag: Tag, attrs, tone, stroked, motion, origin, delay, children } = shape;
  const className = [tone ? styles[tone] : "", stroked ? styles.stroke : ""]
    .filter(Boolean)
    .join(" ");
  const style: CSSProperties = {
    ...(origin ? { transformOrigin: `${origin[0]}px ${origin[1]}px` } : {}),
    ...(delay !== undefined ? { animationDelay: `${delay}s` } : {}),
  };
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
 * ambient loops pause while it is off screen; reduced motion stills them.
 */
export function PaperStreet({ lit }: PaperStreetProps) {
  const layers = useMemo(() => buildPaperStreet(), []);
  const ref = useRef<HTMLDivElement>(null);
  const [onScreen, setOnScreen] = useState(true);

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries.find((e) => e.target === node);
      if (entry) setOnScreen(entry.isIntersecting);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={styles.paperStreet}
      aria-hidden="true"
      data-testid="paper-street"
      data-lit={lit ? "" : undefined}
      data-paused={onScreen ? undefined : ""}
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
