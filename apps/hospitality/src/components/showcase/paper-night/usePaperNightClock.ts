import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { frameAt, inAny, type NightFrame } from "./night-frame.js";
import { IDLE_DRIFT_AFTER_MS, PAPER_SCENES } from "./night-script.js";
import { initialTimeline, jumpTo, stepTimeline, type Timeline } from "./night-timeline.js";
import { nightArt } from "./night-shapes.js";
import styles from "./paper-night.module.css";

/** Longest frame gap the virtual clock will count, so a stalled tab cannot leap a scene. */
const MAX_FRAME_MS = 100;
const POINTER_EASE = 0.045;

interface Options {
  readonly sceneRef: RefObject<HTMLElement | null>;
  readonly clockRef: RefObject<HTMLElement | null>;
  /** True while the night should advance on its own. */
  readonly playing: boolean;
  readonly reduced: boolean;
}

export interface PaperNightClock {
  /** Scene the clock last settled on, for the caption and the current hour button. */
  readonly settled: number;
  /** Hour button to mark current: the scene a pick is gliding to, else the settled one. */
  readonly current: number;
  readonly jump: (to: number) => void;
}

interface Controls {
  readonly jump: (to: number) => void;
  readonly sync: () => void;
}

interface Toggle {
  readonly el: Element;
  readonly cls: string;
  readonly spans: ReturnType<typeof nightArt>["regs"][number]["spans"];
  on: boolean | null;
}

const NO_CONTROLS: Controls = { jump: () => undefined, sync: () => undefined };

function place(e: Element | null, p: { x: number; y: number; opacity: number }): void {
  if (!e) return;
  e.setAttribute("transform", `translate(${p.x.toFixed(1)},${p.y.toFixed(1)})`);
  e.setAttribute("opacity", p.opacity.toFixed(2));
}

/**
 * Runs the paper night's own clock. One rAF loop moves the hour, paints the
 * street imperatively (variables, class toggles, attributes; React never
 * re-renders per frame) and eases the parallax. The loop runs only while the
 * night is playing, on screen and in a visible tab; a glide the visitor asks
 * for (an hour button) runs even while paused. Scrolling never moves the
 * clock.
 */
export function usePaperNightClock({
  sceneRef,
  clockRef,
  playing,
  reduced,
}: Options): PaperNightClock {
  const [settled, setSettled] = useState(0);
  // The scene a visitor's pick is gliding to; cleared once the clock settles anywhere.
  const [picked, setPicked] = useState<number | null>(null);
  const liveRef = useRef({ playing, reduced });
  const controlsRef = useRef<Controls>(NO_CONTROLS);

  useEffect(() => {
    const root = sceneRef.current;
    if (!root) return undefined;
    const art = nightArt();
    const find = (sel: string) => root.querySelector(sel);

    const toggles: Toggle[] = [...root.querySelectorAll("[data-reg]")].flatMap((el) => {
      const reg = art.regs[Number(el.getAttribute("data-reg"))];
      if (!reg) return [];
      const cls = reg.cls === "on" ? (styles["on"] ?? "on") : (styles["closed"] ?? "closed");
      return [{ el, cls, spans: reg.spans, on: null }];
    });
    const walkers = [...root.querySelectorAll("[data-walker]")];
    const sun = find('[data-pn="sun"]');
    const moon = find('[data-pn="moon"]');
    const stars = find('[data-pn="stars"]');
    const birds = find('[data-pn="birds"]');
    const skyTop = find('[data-pn="skyTop"]');
    const skyBottom = find('[data-pn="skyBottom"]');
    const layers = [...root.querySelectorAll<HTMLElement>("[data-depth]")].map((el) => ({
      el,
      depth: Number(el.getAttribute("data-depth")),
    }));

    let timeline: Timeline = initialTimeline(0);
    let lastH: number | null = null;
    const paint = (frame: NightFrame) => {
      if (frame.h === lastH) return;
      lastH = frame.h;
      for (const [name, value] of Object.entries(frame.vars)) root.style.setProperty(name, value);
      skyTop?.setAttribute("stop-color", frame.skyTop);
      skyBottom?.setAttribute("stop-color", frame.skyBottom);
      stars?.setAttribute("opacity", frame.stars.toFixed(2));
      birds?.setAttribute("opacity", frame.birds.toFixed(2));
      place(sun, frame.sun);
      place(moon, frame.moon);
      for (const t of toggles) {
        const on = inAny(frame.h, t.spans);
        if (on === t.on) continue;
        t.on = on;
        t.el.classList.toggle(t.cls, on);
      }
      walkers.forEach((w, i) => {
        const wf = frame.walkers[i];
        if (wf) place(w, wf);
      });
      if (clockRef.current) clockRef.current.textContent = frame.clock;
    };

    // Parallax: the pointer steers the paper, and a slow drift takes over when it rests.
    let tx = 0;
    let ty = 0;
    let cx = 0;
    let cy = 0;
    let lastPointer = -1e9;
    let width = root.clientWidth;
    const onResize = () => {
      width = root.clientWidth;
    };
    const onPointer = (e: PointerEvent) => {
      const r = root.getBoundingClientRect();
      tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
      ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
      lastPointer = performance.now();
    };
    const scaleOf = (depth: number) => (1.035 + depth * 0.035).toFixed(3);
    const parallax = (now: number) => {
      let gx = tx;
      let gy = ty;
      if (now - lastPointer > IDLE_DRIFT_AFTER_MS) {
        const t = now / 1000;
        gx = Math.sin(t * 0.23) * 0.5;
        gy = Math.sin(t * 0.17) * 0.25;
      }
      cx += (gx - cx) * POINTER_EASE;
      cy += (gy - cy) * POINTER_EASE;
      for (const l of layers) {
        const k = width * 0.022 * l.depth;
        l.el.style.transform = `translate3d(${(-cx * k).toFixed(2)}px,${(-cy * k * 0.5).toFixed(2)}px,0) scale(${scaleOf(l.depth)})`;
      }
    };
    const restParallax = () => {
      for (const l of layers) l.el.style.transform = `scale(${scaleOf(l.depth)})`;
    };

    // The loop. `virtual` is the night's own time: it counts frame gaps only
    // while frames run, so pausing, scrolling away or hiding the tab never
    // shortens a rest or skips a scene.
    let raf = 0;
    let virtual = 0;
    let lastFrame: number | null = null;
    let onScreen = true;
    let tabVisible = typeof document === "undefined" || !document.hidden;
    let settledIdx = 0;

    const wantsFrames = () =>
      onScreen && tabVisible && (liveRef.current.playing || timeline.phase === "move");

    const frame = (now: number) => {
      raf = 0;
      if (!wantsFrames()) {
        lastFrame = null;
        root.toggleAttribute("data-paused", true);
        return;
      }
      virtual += lastFrame === null ? 0 : Math.min(now - lastFrame, MAX_FRAME_MS);
      lastFrame = now;
      timeline = stepTimeline(timeline, virtual, liveRef.current.reduced);
      root.toggleAttribute("data-moving", timeline.phase === "move");
      if (timeline.phase === "hold" && timeline.idx !== settledIdx) {
        settledIdx = timeline.idx;
        setSettled(timeline.idx);
        setPicked(null);
      }
      paint(frameAt(timeline.curH));
      if (liveRef.current.reduced) restParallax();
      else parallax(now);
      raf = requestAnimationFrame(frame);
    };

    const sync = () => {
      root.toggleAttribute("data-paused", !wantsFrames());
      if (wantsFrames() && !raf) raf = requestAnimationFrame(frame);
    };
    controlsRef.current = {
      jump: (to) => {
        timeline = jumpTo(timeline, to, virtual);
        sync();
      },
      sync,
    };

    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver((entries) => {
            const last = entries[entries.length - 1];
            if (last) onScreen = last.isIntersecting;
            sync();
          });
    observer?.observe(root);
    const onVisibility = () => {
      tabVisible = !document.hidden;
      sync();
    };
    document.addEventListener("visibilitychange", onVisibility);
    root.addEventListener("pointermove", onPointer);
    window.addEventListener("resize", onResize);

    // First paint: the afternoon briefing, before any frame.
    paint(frameAt(timeline.curH));
    restParallax();
    sync();

    return () => {
      if (raf) cancelAnimationFrame(raf);
      observer?.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      root.removeEventListener("pointermove", onPointer);
      window.removeEventListener("resize", onResize);
      controlsRef.current = NO_CONTROLS;
    };
  }, [sceneRef, clockRef]);

  // Play, pause and a reduced-motion change take effect at once.
  useEffect(() => {
    liveRef.current = { playing, reduced };
    controlsRef.current.sync();
  }, [playing, reduced]);

  const jump = useCallback((to: number) => {
    if (to < 0 || to >= PAPER_SCENES.length) return;
    setPicked(to);
    controlsRef.current.jump(to);
  }, []);

  return { settled, current: picked ?? settled, jump };
}
