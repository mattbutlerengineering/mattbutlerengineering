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

/** Stamped onto `history.state` so two visits to the same path stay distinct. */
export const HISTORY_SCROLL_ENTRY_KEY = "mbeScrollEntry";

const RESTORE_TIMEOUT_MS = 5000;
const ROUTE_FALLBACK_SELECTOR = "[data-route-fallback]";
const RENDERED_PATH_SELECTOR = "[data-rendered-path]";

type ScrollMap = Record<string, number>;

function historyState(): Record<string, unknown> {
  const state = window.history.state as unknown;
  if (state !== null && typeof state === "object" && !Array.isArray(state)) {
    return { ...(state as Record<string, unknown>) };
  }
  return {};
}

/**
 * Full `<a href>` loads restart the router at `{ idx: 0 }` with no key, so
 * idx plus the path is shared by every later visit to that path. A token
 * written onto this history entry survives Back, including a full reload.
 */
function newEntryToken(): string {
  // `crypto.randomUUID` exists only in a secure context. Plain http on a
  // non-localhost host leaves it undefined, and this runs before React mounts.
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function ensureEntryToken(): string {
  const state = historyState();
  const existing = state[HISTORY_SCROLL_ENTRY_KEY];
  if (typeof existing === "string" && existing.length > 0) return existing;
  const token = newEntryToken();
  history.replaceState({ ...state, [HISTORY_SCROLL_ENTRY_KEY]: token }, "");
  return token;
}

function entryId(): string {
  return `${ensureEntryToken()}|${window.location.pathname}${window.location.search}${window.location.hash}`;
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

function destinationRendered(): boolean {
  // On `popstate` the URL has changed but the page being left is still on
  // screen, and it may be tall enough to take the offset by itself.
  const rendered = document.querySelector(RENDERED_PATH_SELECTOR);
  if (rendered?.getAttribute("data-rendered-path") !== window.location.pathname) return false;
  return document.querySelector(ROUTE_FALLBACK_SELECTOR) === null;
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
  ensureEntryToken();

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
    // A saved 0 is a real offset. Skipping it leaves the previous page's
    // scroll in place, because `scrollRestoration` is manual.
    if (stored === undefined) return;

    const startedId = entryId();
    restoring = true;
    // Set when the destination first renders. A slow route chunk must not use
    // up the timeout: clamping to its skeleton loses the offset for good. Until
    // then only the observer wakes this, and user input or a navigation cancels.
    let renderedAt: number | null = null;
    const finish = (top: number) => {
      applyOffset(top);
      restoring = false;
      stopWaiting();
    };
    const attempt = () => {
      if (cancelled || !restoring) return;
      if (entryId() !== startedId) {
        cancelRestore();
        return;
      }
      if (!destinationRendered()) return;
      if (renderedAt === null) {
        renderedAt = Date.now();
        // Backstop for a hidden tab, where animation frames do not run.
        timeout = window.setTimeout(attempt, RESTORE_TIMEOUT_MS);
      }
      if (maxScroll() + 1 >= stored) {
        finish(stored);
      } else if (Date.now() - renderedAt >= RESTORE_TIMEOUT_MS) {
        finish(Math.min(stored, maxScroll()));
      } else {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(attempt);
      }
    };

    observer = new MutationObserver(attempt);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributeFilter: ["data-rendered-path"],
    });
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
    ensureEntryToken();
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
