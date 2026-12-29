// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startShell, type ShellDeps } from "./shell.js";

const NEXT_TICK_MS = 0;
const SHORT_TIMEOUT_MS = 5;
const flush = () => new Promise((r) => setTimeout(r, NEXT_TICK_MS));

function deps(overrides: Partial<ShellDeps> = {}) {
  const unmount = vi.fn();
  const mount = vi.fn((el: HTMLElement) => {
    el.textContent = `app ${el.dataset["app"]}`;
    return unmount;
  });
  const render = vi.fn();
  const all: ShellDeps = {
    loadApp: vi.fn(async () => ({ mount })),
    loadNav: vi.fn(async () => ({ mount: () => ({ render }) })),
    setStylesheet: vi.fn(async () => () => {}),
    ...overrides,
  };
  return { all, mount, unmount, render };
}

let stop: () => void = () => {};

/** Changes the address as Back would: without the shell seeing a history call. */
const nativeReplace = (path: string) =>
  History.prototype.replaceState.call(window.history, null, "", path);

/** Load failures are logged on purpose; the warning guard fails on unexpected output. */
const expectLoggedFailure = () => vi.spyOn(console, "error").mockImplementation(() => {});

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  document.body.innerHTML = '<div id="mbe-nav-home" hidden></div><div id="mbe-app"></div>';
});
afterEach(() => stop());

function click(href: string) {
  const a = document.createElement("a");
  a.href = href;
  document.body.append(a);
  const event = new MouseEvent("click", { bubbles: true, cancelable: true });
  a.dispatchEvent(event);
  a.remove();
  return event;
}

const appRoot = () => document.getElementById("mbe-app")!;
const home = () => document.getElementById("mbe-nav-home")!;

describe("shell", () => {
  it("mounts the app that owns the path", async () => {
    window.history.replaceState(null, "", "/gen/");
    const { all } = deps();
    stop = await startShell(all);
    expect(appRoot().textContent).toBe("app gen");
  });

  it("swaps apps on a cross-app link without leaving the document", async () => {
    const { all, unmount } = deps();
    stop = await startShell(all);
    const event = click("/rialto/");
    await flush();
    expect(event.defaultPrevented).toBe(true);
    expect(window.location.pathname).toBe("/rialto/");
    expect(unmount).toHaveBeenCalledTimes(1);
    expect(appRoot().textContent).toBe("app rialto");
    expect(document.title).toBe("Rialto — Design System");
  });

  it("hands a link inside the current app to that app's router", async () => {
    const { all, mount } = deps();
    stop = await startShell(all);
    const onPop = vi.fn();
    window.addEventListener("popstate", onPop);
    click("/shipped");
    await flush();
    window.removeEventListener("popstate", onPop);
    expect(onPop).toHaveBeenCalledTimes(1);
    expect(mount).toHaveBeenCalledTimes(1);
  });

  it("follows back and forward across apps", async () => {
    const { all } = deps();
    stop = await startShell(all);
    window.history.pushState(null, "", "/hospitality/");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await flush();
    expect(appRoot().textContent).toBe("app hospitality");
  });

  it("moves one navigation node into the app's slot and takes it back", async () => {
    const { all, render } = deps();
    stop = await startShell(all);
    const slot = document.createElement("div");
    appRoot().append(slot);
    const claim = window.__mbeHost!.claimNav(slot, { currentApp: "marketing" })!;
    const node = slot.firstElementChild!;
    expect(node.id).toBe("mbe-host-nav");
    expect(render).toHaveBeenLastCalledWith({ currentApp: "marketing" });
    claim.release();
    expect(home().firstElementChild).toBe(node);
    expect(home().hidden).toBe(true);
  });

  it("ignores a release from a claim that was replaced", async () => {
    const { all } = deps();
    stop = await startShell(all);
    const first = document.createElement("div");
    const second = document.createElement("div");
    const old = window.__mbeHost!.claimNav(first, { currentApp: "gen" })!;
    window.__mbeHost!.claimNav(second, { currentApp: "gen" });
    old.release();
    expect(second.firstElementChild?.id).toBe("mbe-host-nav");
  });

  it("tells apps to use their own navigation when the remote fails to load", async () => {
    expectLoggedFailure();
    const { all } = deps({ loadNav: vi.fn(async () => Promise.reject(new Error("down"))) });
    stop = await startShell(all);
    expect(
      window.__mbeHost!.claimNav(document.createElement("div"), { currentApp: "gen" })
    ).toBeNull();
    expect(appRoot().textContent).toBe("app marketing");
  });

  it("offers a retry and visible navigation when an app fails to load", async () => {
    expectLoggedFailure();
    const good = deps();
    const loadApp = vi
      .fn()
      .mockRejectedValueOnce(new Error("down"))
      .mockImplementation(good.all.loadApp);
    const { all, render } = deps({ loadApp });
    stop = await startShell(all);
    expect(appRoot().querySelector('[role="alert"]')).not.toBeNull();
    expect(home().hidden).toBe(false);
    expect(render).toHaveBeenLastCalledWith(expect.objectContaining({ currentPath: "/" }));
    appRoot().querySelector("button")!.click();
    await flush();
    expect(appRoot().textContent).toBe("app marketing");
  });

  it("drops an app that finishes loading after the visitor moved on", async () => {
    let finish: () => void = () => {};
    const good = deps();
    const loadApp = vi.fn(async (app) => {
      if (app.id === "rialto") await new Promise<void>((r) => (finish = r));
      return good.all.loadApp(app);
    });
    const { all } = deps({ loadApp });
    stop = await startShell(all);
    click("/rialto/");
    click("/gen/");
    await flush();
    finish();
    await flush();
    expect(appRoot().textContent).toBe("app gen");
    expect(appRoot().children).toHaveLength(1);
  });

  it("leaves a link to the browser while the app has unsaved work, so it can prompt", async () => {
    const { all, unmount } = deps();
    stop = await startShell(all);
    const guard = (event: Event) => event.preventDefault();
    window.addEventListener("beforeunload", guard);
    const swallow = (event: Event) => event.preventDefault();
    let handledByShell = true;
    window.addEventListener(
      "click",
      (event) => {
        handledByShell = event.defaultPrevented;
        swallow(event);
      },
      { once: true }
    );
    click("/rialto/");
    await flush();
    window.removeEventListener("beforeunload", guard);
    expect(handledByShell).toBe(false);
    expect(unmount).not.toHaveBeenCalled();
  });

  it("never fakes the page leaving, which apps act on", async () => {
    const { all } = deps();
    stop = await startShell(all);
    const onHide = vi.fn();
    window.addEventListener("pagehide", onHide);
    click("/shipped");
    click("/gen/");
    window.removeEventListener("pagehide", onHide);
    expect(onHide).not.toHaveBeenCalled();
  });

  it("puts the address back before leaving a dirty app on Back", async () => {
    window.history.replaceState(null, "", "/hospitality/");
    const leave = vi.fn();
    const { all, unmount } = deps({ leave });
    stop = await startShell(all);
    window.history.pushState(null, "", "/hospitality/floor");
    const guard = (event: Event) => event.preventDefault();
    window.addEventListener("beforeunload", guard);
    // Back to another app: the browser has already changed the address.
    nativeReplace("/status");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await flush();
    window.removeEventListener("beforeunload", guard);
    expect(window.location.pathname).toBe("/hospitality/floor");
    expect(leave).toHaveBeenCalledWith("/status");
    expect(unmount).not.toHaveBeenCalled();
  });

  it("forgets a remote that did not answer, so a retry fetches it again", async () => {
    expectLoggedFailure();
    const forget = vi.fn();
    const { all } = deps({
      forget,
      loadTimeoutMs: SHORT_TIMEOUT_MS,
      loadApp: vi.fn(() => new Promise<never>(() => {})),
    });
    stop = await startShell(all);
    expect(forget).toHaveBeenCalledWith(expect.objectContaining({ id: "marketing" }));
  });

  it("drops the previous app's styles at once, not when the next app arrives", async () => {
    const removed: string[] = [];
    const good = deps();
    const { all } = deps({
      setStylesheet: vi.fn(async (href: string) => () => void removed.push(href)),
      loadApp: vi.fn(async (app) => {
        if (app.id === "hospitality") await new Promise<void>(() => {});
        return good.all.loadApp(app);
      }),
    });
    stop = await startShell(all);
    click("/hospitality/");
    expect(removed).toEqual(["/mfe/style.css"]);
  });

  it("retries the failed app when a link stays inside it", async () => {
    expectLoggedFailure();
    const good = deps();
    const loadApp = vi
      .fn()
      .mockRejectedValueOnce(new Error("down"))
      .mockImplementation(good.all.loadApp);
    stop = await startShell(deps({ loadApp }).all);
    click("/");
    await flush();
    expect(appRoot().textContent).toBe("app marketing");
  });

  it("removes the stylesheet of an app that fails to load", async () => {
    expectLoggedFailure();
    const remove = vi.fn();
    const { all } = deps({
      setStylesheet: vi.fn(async () => remove),
      loadApp: vi.fn(async () => Promise.reject(new Error("down"))),
    });
    stop = await startShell(all);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("treats a swap that interrupts another as a swap", async () => {
    const good = deps();
    const loadApp = vi.fn(async (app) => {
      if (app.id === "rialto") await new Promise<void>(() => {});
      return good.all.loadApp(app);
    });
    stop = await startShell(deps({ loadApp }).all);
    click("/rialto/");
    click("/gen/");
    await flush();
    expect(document.title).toBe("Gen | Matt Butler Engineering");
    expect(document.activeElement).toBe(appRoot().firstElementChild);
  });

  it("does not wait for ever on a remote that never answers", async () => {
    expectLoggedFailure();
    const never = () => new Promise<never>(() => {});
    const { all } = deps({ loadNav: vi.fn(never), loadTimeoutMs: SHORT_TIMEOUT_MS });
    stop = await startShell(all);
    expect(appRoot().textContent).toBe("app marketing");
  });
});
