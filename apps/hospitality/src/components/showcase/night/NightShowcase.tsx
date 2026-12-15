import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PaperStreet } from "../PaperStreet.js";
import { useInViewPlayback } from "../useInViewPlayback.js";
import { nightArtState } from "./night-art.js";
import { NIGHT_SCENES, type NightScene } from "./night-timeline.js";
import styles from "./night.module.css";

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;
}

/** One step of the night. It plays while it is in view and rewinds when it leaves. */
function NightStep({
  scene,
  index,
  current,
}: {
  scene: NightScene;
  index: number;
  current: boolean;
}) {
  const { ref, playing } = useInViewPlayback<HTMLElement>();
  const run = playing && !prefersReducedMotion();
  const art = nightArtState(index);
  const { t } = useTranslation();
  return (
    <section
      ref={ref}
      id={scene.id}
      data-night-scene={scene.id}
      tabIndex={-1}
      className={styles.step}
      data-testid="night-step"
      data-index={index}
      data-playing={run ? "" : undefined}
      data-current={current ? "" : undefined}
      aria-labelledby={`night-headline-${scene.id}`}
    >
      <div className={styles.stage} data-scene-index={index} aria-hidden="true">
        {art && <PaperStreet lit={art.signLit} night={art} playing={run} />}
      </div>
      {art?.note && (
        <aside className={styles.note} data-testid="night-note">
          <p className={styles.noteTitle}>{t(`showcase.night.notes.${art.note}.title`)}</p>
          <p className={styles.noteBody}>{t(`showcase.night.notes.${art.note}.body`)}</p>
        </aside>
      )}
      <p className={styles.hour}>
        {scene.hour} · {scene.label}
      </p>
      <h2 id={`night-headline-${scene.id}`} className={styles.headline}>
        {scene.headline}
      </h2>
      <p className={styles.sub}>{scene.sub}</p>
    </section>
  );
}

/**
 * The paper-cut night: nine steps in a vertical scroll sequence. Each step's
 * animation plays as it arrives on screen and replays on return; nothing runs
 * on a timer. The clock nav follows the step crossing the middle of the
 * viewport and scrolls to a step on click. Reduced motion shows every step
 * static.
 */
export function NightShowcase() {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [current, setCurrent] = useState(0);

  // The landing mounts after the browser's own fragment scroll has run, so a
  // `/hospitality#prep` link finds nothing to land on until the steps exist.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!NIGHT_SCENES.some((scene) => scene.id === id)) return;
    const step = containerRef.current?.querySelector<HTMLElement>(`[id="${id}"]`);
    step?.scrollIntoView({ block: "start" });
    // Native fragment navigation also moves the focus start point; keyboard users tab on from here.
    step?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const centred = entries.find((entry) => entry.isIntersecting);
        const index = Number(centred?.target.getAttribute("data-index"));
        if (centred && Number.isInteger(index)) setCurrent(index);
      },
      { rootMargin: "-50% 0px -50% 0px" }
    );
    container.querySelectorAll("[data-index]").forEach((step) => observer.observe(step));
    return () => observer.disconnect();
  }, []);

  const jump = (to: number) => {
    const step = containerRef.current?.querySelectorAll("[data-index]")[to];
    step?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
  };

  return (
    <div ref={containerRef} className={styles.night} data-testid="night-showcase">
      <nav className={styles.nav} aria-label={t("showcase.night.navLabel")}>
        {NIGHT_SCENES.map((s, i) => (
          <button
            key={s.hour}
            type="button"
            className={styles.navButton}
            aria-current={i === current ? "step" : undefined}
            onClick={() => jump(i)}
          >
            {s.hour}
          </button>
        ))}
      </nav>
      {NIGHT_SCENES.map((scene, i) => (
        <NightStep key={scene.id} scene={scene} index={i} current={i === current} />
      ))}
    </div>
  );
}
