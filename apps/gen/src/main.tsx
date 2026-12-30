import "@mattbutlerengineering/rialto/styles";
import "./index.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import { ErrorBoundary, RialtoProvider, ToastProvider } from "@mattbutlerengineering/rialto";
import { AuthProvider } from "@mbe/auth/react";
import { initSentry, handleErrorBoundary } from "@mbe/sentry/react";
import { buildGenAuthConfig } from "./auth-config.js";
import { genRoutes } from "./routes.js";

initSentry({
  appName: "gen",
  dsn: import.meta.env.VITE_SENTRY_DSN,
  environment: import.meta.env.MODE,
});

// Auth config from environment. Sign-out returns to /gen (an Allowed Logout
// URL), not /gen/callback, which Auth0 rejects with HTTP 400.
const authConfig = buildGenAuthConfig(
  {
    authority: import.meta.env.VITE_AUTH_AUTHORITY,
    clientId: import.meta.env.VITE_AUTH_CLIENT_ID,
    redirectUri: import.meta.env.VITE_AUTH_REDIRECT_URI,
    audience: import.meta.env.VITE_AUTH_AUDIENCE,
  },
  window.location.origin
);

/** Theme persistence and live OS tracking are owned by RialtoProvider (`persistTheme`). */
function ThemedApp({ router }: { readonly router: ReturnType<typeof createBrowserRouter> }) {
  return (
    <RialtoProvider persistTheme>
      <ToastProvider placement="top-end">
        <AuthProvider config={authConfig}>
          <ErrorBoundary onError={handleErrorBoundary}>
            <RouterProvider router={router} />
          </ErrorBoundary>
        </AuthProvider>
      </ToastProvider>
    </RialtoProvider>
  );
}

/**
 * Uses createBrowserRouter (React Router v7 recommended API) instead of
 * BrowserRouter to ensure basename is correctly applied on deep links.
 */
export function mountApp(element: HTMLElement): () => void {
  const router = createBrowserRouter(genRoutes, { basename: "/gen" });
  const root = createRoot(element);
  root.render(
    <StrictMode>
      <ThemedApp router={router} />
    </StrictMode>
  );
  return () => {
    root.unmount();
    router.dispose();
  };
}

// Inside the shell (ADR-084) the shell calls `mountApp`; a standalone page mounts itself.
if (!window.__mbeHost) {
  mountApp(document.getElementById("root")!);
}
