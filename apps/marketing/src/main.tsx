/* eslint-disable react-refresh/only-export-components -- entry point, not a fast-refresh module */
import "@mattbutlerengineering/rialto/styles";
import "./global.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import {
  RialtoProvider,
  ErrorBoundary,
  ToastProvider,
  useTheme,
} from "@mattbutlerengineering/rialto";

import { unregisterStaleServiceWorkers } from "@mattbutlerengineering/rialto";
import { registerServiceWorker } from "./utils/register-service-worker";
import { initSentry, handleErrorBoundary, reportHandledError } from "@mbe/sentry/react";
import { QueryProvider } from "./providers/QueryProvider.js";
import { App } from "./App";
import { installHistoryScrollRestoration } from "./history-scroll-restoration.js";
import { installPreloadErrorReload } from "./utils/preload-reload";

initSentry({
  appName: "marketing",
  dsn: import.meta.env.VITE_SENTRY_DSN,
  environment: import.meta.env.MODE,
});

installPreloadErrorReload();

/* ── Root component ───────────────────────────── */
function ThemedApp() {
  const { theme, toggleTheme } = useTheme();
  return <App theme={theme} onThemeToggle={toggleTheme} />;
}

function Root() {
  return (
    // RialtoProvider MUST wrap BrowserRouter (outside it).
    // `presenting` vibe: more whitespace + softer radii for the marketing surface.
    <RialtoProvider persistTheme vibe="presenting">
      <ToastProvider>
        <ErrorBoundary onError={handleErrorBoundary}>
          <QueryProvider>
            <BrowserRouter>
              <ThemedApp />
            </BrowserRouter>
          </QueryProvider>
        </ErrorBoundary>
      </ToastProvider>
    </RialtoProvider>
  );
}

// Scroll restoration runs before React mounts and is only a convenience, so a
// browser that refuses one of its calls must not leave the page blank.
function startHistoryScroll(): () => void {
  try {
    return installHistoryScrollRestoration();
  } catch (error) {
    reportHandledError(error, "history-scroll-restoration");
    // The install may have stopped after switching native restoration off.
    window.history.scrollRestoration = "auto";
    return () => undefined;
  }
}

export function mountApp(element: HTMLElement): () => void {
  const stopHistoryScroll = startHistoryScroll();
  const root = createRoot(element);
  root.render(
    <StrictMode>
      <Root />
    </StrictMode>
  );
  return () => {
    stopHistoryScroll();
    root.unmount();
  };
}

// Inside the shell (ADR-084) the shell calls `mountApp`; a standalone page mounts itself.
if (!window.__mbeHost) {
  // Unregister stale service workers (e.g. from previous misconfigured builds)
  unregisterStaleServiceWorkers();
  void registerServiceWorker();
  mountApp(document.getElementById("root")!);
}
