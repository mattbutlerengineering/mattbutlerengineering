import { expect, type Page } from "@playwright/test";

/** Only position the shell. The timeline grid and chat history own their own scroll. */
export async function prepareVisualScroll(page: Page): Promise<void> {
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        await document.fonts.ready;
        const sidebar = document.querySelector<HTMLElement>("[data-sidebar-scroll]");
        const main = document.getElementById("main-content");
        const root = document.scrollingElement;
        // The smallest offset that shows the active rail link is independent of prior scroll.
        const target = () => {
          if (sidebar?.dataset.sidebarScroll !== "rail") return 0;
          const link = sidebar.querySelector('[aria-current="page"]');
          if (!link || !sidebar.clientHeight) return 0;
          const bottom = link.getBoundingClientRect().bottom - sidebar.getBoundingClientRect().top;
          return Math.max(0, Math.round(sidebar.scrollTop + bottom - sidebar.clientHeight));
        };
        const top = target();
        root?.scrollTo({ top: 0, left: 0, behavior: "instant" });
        main?.scrollTo({ top: 0, left: 0, behavior: "instant" });
        sidebar?.scrollTo({ top, left: 0, behavior: "instant" });
        for (let frame = 0; frame < 2; frame++) {
          await new Promise(requestAnimationFrame);
          for (const [name, el, expected] of [
            ["document", root, 0],
            ["main", main, 0],
            ["sidebar", sidebar, top],
          ] as const) {
            if (el && (!el.isConnected || el.scrollLeft !== 0 || el.scrollTop !== expected)) {
              return { name, expected, x: el.scrollLeft, y: el.scrollTop };
            }
          }
          if (target() !== top) return "sidebar layout changed";
        }
        return "stable";
      })
    )
    .toBe("stable");
}
