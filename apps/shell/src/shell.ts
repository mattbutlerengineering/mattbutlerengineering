import { linkTarget, resolveApp, type AppRemote } from "@mbe/mfe";
import type { AppModule, NavModule } from "@mbe/mfe";

export interface ShellDeps {
  loadApp(app: AppRemote): Promise<AppModule>;
  loadNav(): Promise<NavModule>;
  /** Adds a stylesheet and resolves once it applies; the result removes it. */
  setStylesheet(href: string): Promise<() => void>;
  loadTimeoutMs?: number;
  /** Called when an app did not load, so the next try fetches it afresh. */
  forget?(app: AppRemote): void;
  /** A document load, which is what shows the browser's unsaved-work prompt. */
  leave?(url: string): void;
}

type Unmount = () => void;

/** How long the navigation stays up for an app that may turn out to have none. */
const UNCLAIMED_NAV_MS = 4000;
/** A remote that has not answered by now is treated as failed. */
const LOAD_TIMEOUT_MS = 15000;

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/**
 * Whether the app has unsaved work: it says so the way it would to the browser,
 * by cancelling `beforeunload`. Such a move is left to a document load, which
 * shows the browser's own prompt.
 */
function hasUnsavedWork(): boolean {
  return !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
}

/**
 * Owns the document: loads the shared navigation once, then mounts whichever app
 * owns the URL and swaps apps without a document load. Returns a stop function.
 */
export async function startShell(deps: ShellDeps): Promise<() => void> {
  const home = document.getElementById("mbe-nav-home")!;
  const root = document.getElementById("mbe-app")!;
  const navNode = document.createElement("div");
  navNode.id = "mbe-host-nav";
  home.append(navNode);

  const timeout = deps.loadTimeoutMs ?? LOAD_TIMEOUT_MS;
  let nav: ReturnType<NavModule["mount"]> | null = null;
  try {
    nav = (await within(timeout, deps.loadNav())).mount(navNode);
  } catch (error) {
    console.error("shell: the navigation remote did not load", error);
  }

  let claimed = 0;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  window.__mbeHost = {
    claimNav(slot, props) {
      if (!nav) return null;
      const id = ++claimed;
      clearTimeout(hideTimer);
      slot.append(navNode);
      home.hidden = true;
      nav.render(props);
      return {
        update: (next) => {
          if (id === claimed) nav.render(next);
        },
        release: () => {
          if (id === claimed) home.append(navNode);
        },
      };
    },
  };

  let current: { id: string; unmount: Unmount; removeStyle: () => void } | null = null;
  let wanted = "";
  let sequence = 0;

  function parkNav(): void {
    claimed++;
    home.append(navNode);
  }

  function showFailure(app: AppRemote): void {
    // Forgotten, so any link back into this app tries it again.
    wanted = "";
    parkNav();
    home.hidden = false;
    nav?.render({ currentApp: app.id, currentPath: window.location.pathname });
    const alert = document.createElement("div");
    alert.setAttribute("role", "alert");
    alert.className = "mbe-shell-failure";
    const text = document.createElement("p");
    text.textContent = "This part of the site did not load.";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Try again";
    retry.addEventListener("click", () => void show());
    const link = document.createElement("a");
    link.href = "/";
    link.textContent = "Go to the home page";
    alert.append(text, retry, link);
    root.replaceChildren(alert);
  }

  async function show(): Promise<void> {
    const app = resolveApp(window.location.pathname);
    if (app.id === wanted) return;
    wanted = app.id;
    const mine = ++sequence;

    // Every move after the first, including one that interrupts another.
    const isSwap = mine > 1;

    // Synchronous up to the first await, so the old app's router never sees the new URL.
    const previous = current;
    current = null;
    if (isSwap) {
      clearTimeout(hideTimer);
      home.hidden = false;
      parkNav();
      // The first page keeps the title the edge served for it.
      document.title = app.title;
    }
    previous?.unmount();
    // At once: its global CSS must not paint whatever loads next.
    previous?.removeStyle();
    root.replaceChildren();

    const container = document.createElement("div");
    container.id = "root";
    container.dataset["app"] = app.id;

    const style = deps.setStylesheet(app.stylesheet);
    // Settled separately, so a stylesheet that arrives for a failed app is still removed.
    const dropStyle = () =>
      void style.then(
        (remove) => remove(),
        () => {}
      );
    try {
      const [removeStyle, module] = await within(timeout, Promise.all([style, deps.loadApp(app)]));
      if (mine !== sequence) return removeStyle();
      root.replaceChildren(container);
      current = { id: app.id, unmount: module.mount(container), removeStyle };
    } catch (error) {
      console.error(`shell: ${app.id} did not load`, error);
      dropStyle();
      deps.forget?.(app);
      if (mine === sequence) showFailure(app);
      return;
    }

    if (isSwap) {
      container.tabIndex = -1;
      container.focus({ preventScroll: true });
      window.scrollTo(0, 0);
      hideTimer = setTimeout(() => (home.hidden = true), UNCLAIMED_NAV_MS);
    }
  }

  function onClick(event: MouseEvent): void {
    const anchor = (event.target as Element).closest?.("a[href]");
    if (!(anchor instanceof HTMLAnchorElement)) return;
    const path = linkTarget(
      { href: anchor.href, target: anchor.target, download: anchor.hasAttribute("download") },
      {
        button: event.button,
        defaultPrevented: event.defaultPrevented,
        modified: event.ctrlKey || event.metaKey || event.shiftKey || event.altKey,
      },
      window.location.origin
    );
    if (path === null) return;
    // A fragment on the page already shown is the browser's job.
    const url = new URL(path, window.location.origin);
    if (url.hash && url.pathname === window.location.pathname) return;
    if (hasUnsavedWork()) return;
    event.preventDefault();
    window.history.pushState(null, "", path);
    // The shell's own listener swaps apps; the current app's router handles the rest.
    window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
  }

  // The address the current app is on. On Back or Forward the browser has
  // already changed it, so this is the only record of where to stay.
  const addressNow = () => window.location.pathname + window.location.search + window.location.hash;
  let address = addressNow();
  const { pushState, replaceState } = window.history;
  const record =
    (write: History["pushState"]): History["pushState"] =>
    (...args) => {
      write.apply(window.history, args);
      address = addressNow();
    };
  window.history.pushState = record(pushState);
  window.history.replaceState = record(replaceState);
  const leave = deps.leave ?? ((url: string) => window.location.assign(url));

  function onPopState(event: PopStateEvent): void {
    const crossing = current && resolveApp(window.location.pathname).id !== current.id;
    if (crossing && hasUnsavedWork()) {
      // Registered before any app's router, so the router never sees this entry.
      event.stopImmediatePropagation();
      const target = addressNow();
      // Restored first, so choosing to stay leaves the address on this app.
      window.history.pushState(null, "", address);
      leave(target);
      return;
    }
    address = addressNow();
    void show();
  }
  window.addEventListener("popstate", onPopState);
  window.addEventListener("click", onClick);
  await show();

  return () => {
    window.removeEventListener("popstate", onPopState);
    window.removeEventListener("click", onClick);
    clearTimeout(hideTimer);
    window.history.pushState = pushState;
    window.history.replaceState = replaceState;
    current?.unmount();
    delete window.__mbeHost;
  };
}
