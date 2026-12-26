import { useEffect, type RefObject } from "react";

/** ChatPanel's message log: the one focusable group it renders. */
const LOG_SELECTOR = '[role="group"][tabindex="0"]';

/**
 * Marks the panel with `data-clipped-top` / `data-clipped-bottom` while the chat log inside it
 * holds content past that edge (#13967), so the stylesheet can show that it scrolls.
 */
export function useClippedEdges(panelRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const panel = panelRef.current;
    const log = panel?.querySelector(LOG_SELECTOR);
    if (!panel || !log) return;

    const measure = () => {
      // 1px of slack: fractional layout sizes round differently per zoom level.
      const below = log.scrollHeight - log.scrollTop - log.clientHeight;
      panel.toggleAttribute("data-clipped-top", log.scrollTop > 1);
      panel.toggleAttribute("data-clipped-bottom", below > 1);
    };

    log.addEventListener("scroll", measure, { passive: true });
    const content = new MutationObserver(measure);
    // Attributes too: unfolding a long reply ("Show more") only flips one.
    content.observe(log, { childList: true, subtree: true, characterData: true, attributes: true });
    // Absent in jsdom; in a browser it covers the panel and composer changing height.
    const size = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    size?.observe(log);
    measure();

    return () => {
      log.removeEventListener("scroll", measure);
      content.disconnect();
      size?.disconnect();
    };
  }, [panelRef]);
}
