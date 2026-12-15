import { useEffect, useState, type RefObject } from "react";
import { SCENES, type SceneId } from "./service-night.js";

const SCENE_IDS: ReadonlySet<string> = new Set(SCENES.map((scene) => scene.id));

function isSceneId(value: string | null | undefined): value is SceneId {
  return typeof value === "string" && SCENE_IDS.has(value);
}

const SCENE_SELECTOR = "[data-scene], [data-night-scene]";

/**
 * Reports which `[data-scene]` (or night step, `[data-night-scene]`) section currently crosses the middle of the
 * viewport. The observer's root margin collapses the viewport to its centre
 * line, so exactly one scene intersects at a time. Starts on the hero, which
 * is also what a visitor without IntersectionObserver keeps.
 */
export function useActiveScene(containerRef: RefObject<HTMLElement | null>): SceneId {
  const [active, setActive] = useState<SceneId>("hero");

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof IntersectionObserver === "undefined") return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        const centred = entries.find((entry) => entry.isIntersecting);
        const id =
          centred?.target.getAttribute("data-scene") ??
          centred?.target.getAttribute("data-night-scene");
        if (isSceneId(id)) setActive(id);
      },
      { rootMargin: "-50% 0px -50% 0px" }
    );
    container.querySelectorAll(SCENE_SELECTOR).forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [containerRef]);

  return active;
}
