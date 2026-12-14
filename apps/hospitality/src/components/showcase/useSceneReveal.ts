import { useMotionPreset } from "@mattbutlerengineering/rialto/providers";
import { useInViewPlayback } from "./useInViewPlayback.js";

/** A reveal needs only a sliver on screen: the copy is the tall part of a scene. */
const REVEAL_THRESHOLD = 0.15;

/**
 * Reveal-on-arrival for a scene's copy or chart: `revealed` flips once the
 * element is actually on screen. Rialto's `useScrollReveal` also forces a reveal
 * after a 3s timer, which on a long page played every scene's entrance while it
 * was still below the fold (#12109). Reduced motion reveals at once: the
 * stylesheet's duration tokens are zero there, so the finished scene shows.
 */
export function useSceneReveal() {
  const { reduced } = useMotionPreset();
  const { ref, playing } = useInViewPlayback<HTMLDivElement>({
    once: true,
    threshold: REVEAL_THRESHOLD,
  });
  return { ref, revealed: reduced || playing };
}
