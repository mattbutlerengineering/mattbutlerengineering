import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Outlet, Navigate, useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import { Suspense } from "react";
import { useAuthGate, signinReturnTo } from "@mbe/auth/react";
import type { AuthGate } from "@mbe/auth/react";
import { Text, Footer } from "@mattbutlerengineering/rialto";
import { siteCopyright, siteFooterColumns } from "@mbe/site-nav";
import { AppNav } from "./components/AppNav.js";
import { currentHostConfig } from "./lib/host-brand.js";
import { useRobotsMeta } from "./hooks/useRobotsMeta.js";
import { useIsNotFoundRoute } from "./hooks/useIsNotFoundRoute.js";
import { useTheme } from "./hooks/use-theme";
import { LoadingPage } from "./pages/LoadingPage";
import { LoginGate } from "./components/LoginGate";
import { CallbackPage } from "./components/CallbackPage";
import { SessionExpiredGate } from "./components/SessionExpiredGate";
import { AuthFailurePage } from "./pages/AuthFailurePage";
import { SignOutPage } from "./pages/SignOutPage";
import { clearChatConversations } from "./constants/chatStorageKey.js";
import styles from "./App.module.css";
import { lazyPage } from "./utils/lazy-page.js";
import { isDemoSessionActive } from "./lib/demo-session.js";

// The signed-out landing is a long, animated page that staff never see once
// signed in, so it stays out of the main bundle.
const ShowcaseLanding = lazyPage(
  () => import("./components/showcase/ShowcaseLanding.js"),
  "ShowcaseLanding"
);
const DemoBanner = lazyPage(() => import("./components/DemoBanner.js"), "DemoBanner");

type NavSky = "light" | "dark" | null;

/**
 * Shared shell for all unauthenticated views (loading, error, login).
 * Renders the skip-link, nav, main content, and a minimal footer.
 */
function UnauthenticatedShell({
  nav,
  children,
  landing = false,
}: {
  readonly nav: ReactNode;
  readonly children: ReactNode;
  /** The showcase landing: a full-width scrolling page, not a centred card. */
  readonly landing?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div
      className={landing ? styles.landingLayout : styles.unauthLayout}
      // The landing scrolls with the document; index.css un-locks html/body for this marker.
      {...(landing ? { "data-guest-surface": "" } : {})}
    >
      <a href="#main-content" className={styles.skipLink}>
        {t("shell.skipToMain")}
      </a>
      {nav}
      <main
        id="main-content"
        tabIndex={-1}
        className={landing ? styles.landingContainer : styles.loginContainer}
      >
        {children}
      </main>
      {currentHostConfig().standalone ? (
        <Footer variant="minimal" className={styles.footer}>
          <Text>{t("shell.copyright", { year: new Date().getFullYear() })}</Text>
        </Footer>
      ) : (
        <Footer
          variant="rich"
          className={styles.footer}
          logo={<Text>{currentHostConfig().brand.logo}</Text>}
          columns={siteFooterColumns()}
          copyright={siteCopyright(new Date().getFullYear())}
        />
      )}
    </div>
  );
}

// Only an unknown URL renders it, and main.tsx already splits it into its own chunk.
const NotFoundPage = lazyPage(() => import("./pages/NotFoundPage.js"), "NotFoundPage");

// Signed-in only; lazy so the venue/query hooks stay off the public landing (#9976).
const ThemeServerSync = lazyPage(
  () => import("./components/ThemeServerSync.js"),
  "ThemeServerSync"
);

/** The screen for each not-yet-ready auth gate phase. */
function unauthenticatedScreen(gate: Exclude<AuthGate, { phase: "ready" }>): ReactNode {
  switch (gate.phase) {
    case "signing-out":
      return <SignOutPage />;
    case "loading":
      return <LoadingPage />;
    // The wait is a credential exchange, not a generic load — show the handshake.
    case "callback":
      return <CallbackPage />;
    case "error":
      return <AuthFailurePage error={gate.error} lane={gate.onCallback ? 1 : 0} />;
    // A lapsed session deserves a "your session ended" moment, not a cold gate.
    case "expired":
      return <SessionExpiredGate />;
    case "signed-out":
      return <LoginGate signedOut={gate.afterSignOut} />;
  }
}

/**
 * A signed-out visitor at the app's root gets the showcase landing. Everyone
 * else who is signed out keeps the plain sign-in gate: a deep link is staff on
 * their way somewhere, a sign-out round-trip deserves its "you're signed out"
 * line, and a standalone host (eat-sheet.com) is the product's own brand, not
 * a place to pitch Matt's work.
 */
function showsShowcaseLanding(
  gate: Exclude<AuthGate, { phase: "ready" }>,
  pathname: string
): boolean {
  return (
    gate.phase === "signed-out" &&
    !gate.afterSignOut &&
    pathname === "/" &&
    !currentHostConfig().standalone
  );
}

/**
 * Root layout route — handles auth gating before any child routes render.
 * Used as the top-level `element` in createBrowserRouter so that
 * route matching (including basename stripping) happens BEFORE auth checks.
 */
export function App() {
  const gate = useAuthGate();
  const demoActive = isDemoSessionActive();
  const { pathname } = useLocation();
  const notFound = useIsNotFoundRoute();
  const [navSky, setNavSky] = useState<NavSky>(null);
  // A sign-out in another tab, or a stale session, never shows the sign-out screen here.
  // An expired session clears it too: the stored copy is the one to come back to.
  useEffect(() => {
    if (gate.phase === "signed-out" || gate.phase === "expired") clearChatConversations();
  }, [gate.phase]);
  // Loaded on demand: a visitor who never signed in has nothing kept, and no need of the code.
  const afterSignOut = gate.phase === "signed-out" && gate.afterSignOut;
  useEffect(() => {
    if (!afterSignOut) return;
    import("./lib/offline-cache.js")
      .then((cache) => cache.clearOfflineCache())
      // Blocked storage kept nothing.
      .catch(() => undefined);
  }, [afterSignOut]);
  // Only the public showcase landing is indexable; everything else behind App is not.
  useRobotsMeta(gate.phase !== "ready" && showsShowcaseLanding(gate, pathname));

  // Leave the initial document at its starting point so the first Tab reaches
  // the skip link, then the header. Focusing #main-content on mount (issue
  // #123, for cross-app loads) makes <main tabIndex={-1}> the sequential-focus
  // starting point: the next Tab enters the page, and Shift+Tab from there
  // lands on the theme toggle, so the skip link and nav only come after the footer.
  const { resolvedTheme: resolved, setTheme } = useTheme();

  const handleThemeToggle = () => {
    setTheme(resolved === "dark" ? "light" : "dark");
  };

  // The showcase landing lends the nav its own light (day, then night) through
  // `navSky`. `display: contents` keeps the nav sticky against the layout.
  const nav = (
    <div className={styles.navSky} data-nav-sky data-theme={navSky ?? undefined}>
      <AppNav
        host={currentHostConfig()}
        signedIn={gate.phase === "ready"}
        theme={resolved}
        onThemeToggle={handleThemeToggle}
      />
    </div>
  );

  // The gate ORDER (which phase for which lifecycle facts + URL) is owned by
  // @mbe/auth's useAuthGate; this component only maps phase → screen.
  if (gate.phase !== "ready" && !demoActive) {
    if (showsShowcaseLanding(gate, pathname)) {
      return (
        <UnauthenticatedShell nav={nav} landing>
          <Suspense fallback={<LoadingPage />}>
            <ShowcaseLanding onSkyChange={setNavSky} preferredTheme={resolved} />
          </Suspense>
        </UnauthenticatedShell>
      );
    }
    // An unknown URL is not a staff deep link: a guest who mistypes a booking or
    // menu link gets a not-found page with a way home, not the sign-in gate (#9990).
    if (gate.phase === "signed-out" && notFound) {
      return (
        <UnauthenticatedShell nav={nav}>
          <Suspense fallback={<LoadingPage />}>
            <NotFoundPage guest />
          </Suspense>
        </UnauthenticatedShell>
      );
    }
    return <UnauthenticatedShell nav={nav}>{unauthenticatedScreen(gate)}</UnauthenticatedShell>;
  }

  return (
    <div className={styles.authLayout} data-testid="auth-layout">
      <Suspense fallback={null}>
        <ThemeServerSync />
      </Suspense>
      {/* Setup has no side nav, so it keeps the bar. Everywhere else the side nav has it (ADR-101). */}
      {pathname.startsWith("/onboarding") && nav}
      {demoActive && (
        <Suspense fallback={null}>
          <DemoBanner />
        </Suspense>
      )}
      <Suspense fallback={<LoadingPage />}>
        <Outlet />
      </Suspense>
    </div>
  );
}

/**
 * Redirect helper for the callback route — after successful auth, navigates
 * to the deep link carried through sign-in, or home when none was carried.
 * The value originates from the attacker-influenceable OIDC state param;
 * `signinReturnTo` re-validates it against open redirects.
 */
export function CallbackRedirect() {
  return <Navigate to={signinReturnTo()} replace />;
}
