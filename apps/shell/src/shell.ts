import { linkTarget, resolveApp, type AppRemote } from "@mbe/mfe";
import type { AppModule, NavModule } from "@mbe/mfe";

export interface ShellDeps {
  loadApp(app: AppRemote): Promise<AppModule>;
  loadNav(): Promise<NavModule>;
  /** Adds a stylesheet and resolves once it applies; the result removes it. */
  setStylesheet(href: string): Promise<() => void>;
}

type Unmount = () => void;

/** How long the navigation stays up for an app that may turn out to have none. */
const UNCLAIMED_NAV_MS = 4000;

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

  let nav: ReturnType<NavModule["mount"]> | null = null;
  try {
    nav = (await deps.loadNav()).mount(navNode);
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
    retry.addEventListener("click", () => {
      wanted = "";
      void show();
    });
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

    // Synchronous up to the first await, so the old app's router never sees the new URL.
    const previous = current;
    current = null;
    if (previous) {
      home.hidden = false;
      parkNav();
      previous.unmount();
    }
    root.replaceChildren();
    // The first page keeps the title the edge served for it.
    if (previous) document.title = app.title;

    const container = document.createElement("div");
    container.id = "root";
    container.dataset["app"] = app.id;

    let removeStyle: () => void = () => {};
    try {
      const [remove, module] = await Promise.all([
        deps.setStylesheet(app.stylesheet),
        deps.loadApp(app),
      ]);
      removeStyle = remove;
      previous?.removeStyle();
      if (mine !== sequence) return removeStyle();
      root.replaceChildren(container);
      current = { id: app.id, unmount: module.mount(container), removeStyle };
    } catch (error) {
      console.error(`shell: ${app.id} did not load`, error);
      previous?.removeStyle();
      removeStyle();
      if (mine === sequence) showFailure(app);
      return;
    }

    if (previous) {
      container.tabIndex = -1;
      container.focus({ preventScroll: true });
      window.scrollTo(0, 0);
      clearTimeout(hideTimer);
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
    event.preventDefault();
    window.history.pushState(null, "", path);
    // The shell's own listener swaps apps; the current app's router handles the rest.
    window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
  }

  const onPopState = () => void show();
  window.addEventListener("popstate", onPopState);
  window.addEventListener("click", onClick);
  await show();

  return () => {
    window.removeEventListener("popstate", onPopState);
    window.removeEventListener("click", onClick);
    clearTimeout(hideTimer);
    current?.unmount();
    delete window.__mbeHost;
  };
}
