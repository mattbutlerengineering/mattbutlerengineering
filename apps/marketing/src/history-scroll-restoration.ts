/**
 * Full `<a href>` header navigations reload the next document. Browser Back
 * then reloads the page that was left, and Chrome restores the saved offset
 * while that document is still the empty shell or the lazy-route fallback.
 * `/metrics` stays short until `/metrics.json` arrives, so restoration clamps
 * (700 → 0 or 554). Persist the offset and reapply it once the page can hold
 * it. Client-side Back uses the same saved offset when the in-memory map
 * was cleared by that reload.
 */

export const HISTORY_SCROLL_STORAGE_KEY = "mbe:marketing-scroll";

const RESTORE_TIMEOUT_MS = 5000;
const ROUTE_FALLBACK_SELECTOR = "[data-route-fallback]";

type ScrollMap = Record<string, number>;

function entryId(): string {
  const state = window.history.state as { idx?: unknown } | null;
  const idx = state !== null && typeof state.idx === "number" ? String(state.idx) : "";
  return `${idx}|${window.location.pathname}${window.location.search}${window.location.hash}`;
}

function readMap(): ScrollMap {
  try {
    const raw = sessionStorage.getItem(HISTORY_SCROLL_STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const map: ScrollMap = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "number" && Number.isFinite(value)) map[key] = value;
    }
    return map;
  } catch (error) {
    // Private mode and quota errors make sessionStorage throw.
    void error;
    return {};
  }
}

function writeMap(map: ScrollMap): void {
  try {
    sessionStorage.setItem(HISTORY_SCROLL_STORAGE_KEY, JSON.stringify(map));
  } catch (error) {
    // Private mode can refuse sessionStorage; Back then keeps the browser default.
    void error;
  }
}

function saveOffset(): void {
  const map = readMap();
  map[entryId()] = window.scrollY;
  writeMap(map);
}

function navigationType(): string {
  if (typeof performance.getEntriesByType !== "function") return "navigate";
  const entry = performance.getEntriesByType("navigation")[0] as
    PerformanceNavigationTiming | undefined;
  return entry?.type ?? "navigate";
}

function maxScroll(): number {
  return Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
}

function pageCanHold(top: number): boolean {
  if (document.querySelector(ROUTE_FALLBACK_SELECTOR)) return false;
  return maxScroll() + 1 >= top;
}

function applyOffset(top: number): void {
  window.scrollTo({ top, left: 0, behavior: "instant" });
}

/**
 * Installs document-level Back/Forward scroll restoration for marketing.
 * Returns a disposer for tests and for `mountApp` unmount.
 */
export function installHistoryScrollRestoration(): () => void {
  const previousRestoration =
    "scrollRestoration" in history ? history.scrollRestoration : undefined;
  if ("scrollRestoration" in history) {
    history.scrollRestoration = "manual";
  }

  let restoring = false;
  let userTookOver = false;
  const save = () => {
    // A Back reload starts at the top while the destination is still short.
    // Saving that clamp would replace the offset this visit has to restore.
    if (restoring) return;
    saveOffset();
  };
  window.addEventListener("scroll", save, { passive: true });
  window.addEventListener("click", save, true);
  window.addEventListener("pagehide", save);

  let cancelled = false;
  let frame = 0;
  let observer: MutationObserver | null = null;
  let timeout = 0;

  const stopWaiting = () => {
    if (frame !== 0) cancelAnimationFrame(frame);
    frame = 0;
    observer?.disconnect();
    observer = null;
    if (timeout !== 0) window.clearTimeout(timeout);
    timeout = 0;
  };

  const cancelRestore = () => {
    if (!restoring) return;
    restoring = false;
    stopWaiting();
  };

  const onUserInput = () => {
    userTookOver = true;
    cancelRestore();
  };

  const restoreStoredOffset = () => {
    const stored = readMap()[entryId()];
    if (stored === undefined || stored <= 0) return;

    const startedId = entryId();
    restoring = true;
    const started = Date.now();
    const attempt = () => {
      if (cancelled || !restoring) return;
      if (entryId() !== startedId) {
        cancelRestore();
        return;
      }
      if (pageCanHold(stored)) {
        applyOffset(stored);
        restoring = false;
        stopWaiting();
        return;
      }
      if (Date.now() - started >= RESTORE_TIMEOUT_MS) {
        applyOffset(Math.min(stored, maxScroll()));
        restoring = false;
        stopWaiting();
        return;
      }
      frame = requestAnimationFrame(attempt);
    };

    observer = new MutationObserver(attempt);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    timeout = window.setTimeout(attempt, RESTORE_TIMEOUT_MS);
    attempt();
  };

  const restoreIfNeeded = (persisted: boolean) => {
    cancelRestore();
    if (persisted || cancelled || userTookOver) return;
    const type = navigationType();
    if (type !== "back_forward" && type !== "reload") return;
    restoreStoredOffset();
  };

  const onPageShow = (event: PageTransitionEvent) => {
    restoreIfNeeded(event.persisted);
  };
  const onPopState = () => {
    // A Back that reloads a story leaves this document in charge of the next
    // Back, which is a client-side POP. `scrollRestoration = "manual"` stops
    // the browser restoring that offset, and `useScrollToTop` has an empty
    // in-memory map after the reload, so reapply the session offset here.
    // Hash entries are included: manual restoration also disables the
    // browser's own Back onto `#main-content`.
    cancelRestore();
    userTookOver = false;
    if (cancelled) return;
    restoreStoredOffset();
  };
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("popstate", onPopState);
  window.addEventListener("wheel", onUserInput, { passive: true });
  window.addEventListener("touchstart", onUserInput, { passive: true });
  window.addEventListener("keydown", onUserInput);
  window.addEventListener("pointerdown", onUserInput);

  restoreIfNeeded(false);

  return () => {
    cancelled = true;
    stopWaiting();
    restoring = false;
    if (previousRestoration !== undefined) {
      history.scrollRestoration = previousRestoration;
    }
    window.removeEventListener("scroll", save);
    window.removeEventListener("click", save, true);
    window.removeEventListener("pagehide", save);
    window.removeEventListener("pageshow", onPageShow);
    window.removeEventListener("popstate", onPopState);
    window.removeEventListener("wheel", onUserInput);
    window.removeEventListener("touchstart", onUserInput);
    window.removeEventListener("keydown", onUserInput);
    window.removeEventListener("pointerdown", onUserInput);
  };
}
