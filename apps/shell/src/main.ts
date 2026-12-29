import { init, loadRemote, registerRemotes } from "@module-federation/runtime";
import { NAV_REMOTE, type AppRemote } from "@mbe/mfe";
import type { AppModule, NavModule } from "@mbe/mfe";
import { startShell } from "./shell.js";
import "./shell.css";

init({ name: "mbe_shell", remotes: [] });

const registered = new Set<string>();
const failed = new Set<string>();

async function load<T>(name: string, entry: string): Promise<T> {
  // `force` drops a failed attempt, so the retry button really refetches.
  if (!registered.has(name) || failed.has(name)) {
    registerRemotes([{ name, entry, type: "module" }], { force: failed.has(name) });
    registered.add(name);
  }
  try {
    const module = await loadRemote<T>(`${name}/mount`);
    if (!module) throw new Error(`empty remote: ${name}`);
    failed.delete(name);
    return module;
  } catch (error) {
    failed.add(name);
    throw error;
  }
}

function setStylesheet(href: string): Promise<() => void> {
  return new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.addEventListener("load", () => resolve(() => link.remove()));
    link.addEventListener("error", () => {
      link.remove();
      reject(new Error(`stylesheet failed: ${href}`));
    });
    document.head.append(link);
  });
}

const remoteName = (app: AppRemote) => `mbe_${app.id}`;

void startShell({
  setStylesheet,
  loadApp: (app: AppRemote) => load<AppModule>(remoteName(app), app.entry),
  // A load the shell gave up on never rejected here, so it is marked from outside.
  forget: (app: AppRemote) => failed.add(remoteName(app)),
  loadNav: async () => {
    await setStylesheet(NAV_REMOTE.stylesheet);
    return load<NavModule>("mbe_nav", NAV_REMOTE.entry);
  },
});
