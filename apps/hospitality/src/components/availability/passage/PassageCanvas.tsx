import { useEffect, useRef, useState } from "react";
import { reportHandledError } from "@mbe/sentry/react";
import type { PassageScene } from "./passage-scene";
import type { PassageStep } from "./passage-layout";

export interface PassageCanvasProps {
  readonly step: PassageStep;
  readonly className?: string;
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;
}

/**
 * The Passage: a decorative three.js scene of the eight gates. The canvas is
 * `aria-hidden` and holds no fact the panel beside it does not. three.js loads
 * by dynamic import, so it stays off the initial bundle (#10475).
 */
export function PassageCanvas({ step, className }: PassageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<PassageScene | null>(null);
  const stepRef = useRef(step);
  const [failed, setFailed] = useState(false);

  // Declared first so the mount effect below reads the step it mounted with.
  useEffect(() => {
    stepRef.current = step;
  }, [step]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    void import("./passage-scene")
      .then(({ startPassageScene }) => {
        const scene = startPassageScene(canvas, {
          step: stepRef.current,
          reducedMotion: prefersReducedMotion(),
        });
        if (cancelled) {
          scene.dispose();
          return;
        }
        sceneRef.current = scene;
      })
      // A stale chunk hash after a deploy, or a renderer that throws: the gate list beside the
      // canvas carries every fact, so drop the canvas and its empty box.
      .catch((error: unknown) => {
        reportHandledError(error, "passage-scene");
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    sceneRef.current?.setStep(step);
  }, [step]);

  if (failed) return null;
  return <canvas ref={canvasRef} className={className} aria-hidden="true" />;
}
