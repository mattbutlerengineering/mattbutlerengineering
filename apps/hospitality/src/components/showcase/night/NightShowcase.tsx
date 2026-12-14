import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useInViewPlayback } from "../useInViewPlayback.js";
import { NIGHT_SCENES, sceneAt, sceneStart } from "./night-timeline.js";
import styles from "./night.module.css";

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;
}

/**
 * The paper-cut night: nine scenes that play in order and wrap, a nav that
 * jumps to any of them, and a placeholder stage per scene (the art lands in
 * later slices). The clock runs only while the section is on screen and not at
 * all under reduced motion; the nav still works then.
 */
export function NightShowcase() {
  const { t } = useTranslation();
  const { ref, playing } = useInViewPlayback<HTMLElement>();
  const [clock, setClock] = useState(0);
  const clockRef = useRef(0);
  const run = playing && !prefersReducedMotion();

  useEffect(() => {
    if (!run) return undefined;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      clockRef.current += now - last;
      last = now;
      setClock(clockRef.current);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [run]);

  const { index } = sceneAt(clock);
  const scene = NIGHT_SCENES[index]!;

  const jump = (to: number) => {
    clockRef.current = sceneStart(to);
    setClock(clockRef.current);
  };

  return (
    <section
      ref={ref}
      className={styles.night}
      data-testid="night-showcase"
      data-playing={run ? "" : undefined}
      aria-labelledby="night-headline"
    >
      <div className={styles.stage} data-scene-index={index} aria-hidden="true" />
      <p className={styles.hour}>
        {scene.hour} · {scene.label}
      </p>
      <h2 id="night-headline" className={styles.headline}>
        {scene.headline}
      </h2>
      <p className={styles.sub}>{scene.sub}</p>
      <nav className={styles.nav} aria-label={t("showcase.night.navLabel")}>
        {NIGHT_SCENES.map((s, i) => (
          <button
            key={s.hour}
            type="button"
            className={styles.navButton}
            aria-current={i === index ? "step" : undefined}
            onClick={() => jump(i)}
          >
            {s.hour}
          </button>
        ))}
      </nav>
    </section>
  );
}
