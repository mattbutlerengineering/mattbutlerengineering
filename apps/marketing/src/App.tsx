import { Suspense } from "react";
import { Routes, Route, Navigate, useLocation } from "react-router";
import { Footer, Skeleton, Text } from "@mattbutlerengineering/rialto";
import { SiteNav } from "@mbe/mfe/react";
import { globalNavProps, siteCopyright, siteFooterColumns } from "@mbe/site-nav";
import { routeFallbackProps, useMainContentFocus } from "./main-content-focus";
import { useScrollToTop } from "./use-scroll-to-top";
import { lazyPage } from "./utils/lazy-page";
import { useRouteMeta } from "./utils/route-meta";
import styles from "./App.module.css";

const HomePage = lazyPage(() => import("./pages/HomePage"), "HomePage");
const StatusPage = lazyPage(() => import("./pages/StatusPage"), "StatusPage");
const NotFoundPage = lazyPage(() => import("./pages/NotFoundPage"), "NotFoundPage");

const HTML_ALIASES = [
  "status",
  "metrics",
  "acmm",
  "ai-health",
  "observability",
  "shipped",
  "work/chat-fills-forms",
  "designs",
] as const;
const MetricsPage = lazyPage(() => import("./pages/MetricsPage"), "MetricsPage");
const AcmmPage = lazyPage(() => import("./pages/AcmmPage"), "AcmmPage");
const AiHealthPage = lazyPage(() => import("./pages/AiHealthPage"), "AiHealthPage");
const ObservabilityPage = lazyPage(() => import("./pages/ObservabilityPage"), "ObservabilityPage");
const ShippedIndexPage = lazyPage(() => import("./pages/ShippedIndexPage"), "ShippedIndexPage");
const ShippedStoryPage = lazyPage(() => import("./pages/ShippedStoryPage"), "ShippedStoryPage");
const DesignsIndexPage = lazyPage(() => import("./pages/DesignsIndexPage"), "DesignsIndexPage");
const DesignPage = lazyPage(() => import("./pages/DesignPage"), "DesignPage");
const WorkChatFillsFormsPage = lazyPage(
  () => import("./pages/WorkChatFillsFormsPage"),
  "WorkChatFillsFormsPage"
);

interface AppProps {
  theme: "light" | "dark";
  onThemeToggle: () => void;
}

const CURRENT_YEAR = new Date().getFullYear();

// Reserves the height HeroSection commits to (minHeight="90vh") for the
// duration of HomePage's lazy-chunk fetch, so the footer never paints
// in-viewport only to be shoved off-screen once the real content mounts
// (#4835 — measured CLS 0.28, single shift sourced from the footer).
function HomeRouteFallback() {
  return (
    <div {...routeFallbackProps}>
      <Skeleton variant="rect" width="100%" height="90vh" />
    </div>
  );
}

// Outer Suspense fallback for every non-home route: without it the main area
// is blank until the page's lazy chunk arrives (#8640).
function RouteFallback() {
  return (
    <div {...routeFallbackProps} role="status" aria-busy="true" aria-label="Loading page">
      <Skeleton variant="rect" width="100%" height="60vh" />
    </div>
  );
}

export function App({ theme, onThemeToggle }: AppProps) {
  useRouteMeta();
  useScrollToTop();
  const { pathname, hash } = useLocation();
  // Not on the initial load. Focusing <main> while the lazy route is still
  // the skeleton above makes the next Tab the footer, ahead of the skip link.
  // Client-side navigations still move focus once that skeleton is gone.
  useMainContentFocus(pathname, hash);

  return (
    <div className={styles.layout}>
      <noscript>
        <style>{`
          #main-content [style*="opacity"] {
            opacity: 1 !important;
            transform: none !important;
          }
        `}</style>
      </noscript>
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <SiteNav
        currentApp="marketing"
        theme={theme}
        onThemeToggle={onThemeToggle}
        {...globalNavProps(pathname)}
      />
      {/* history-scroll-restoration waits for this to match the URL. */}
      <main id="main-content" tabIndex={-1} className={styles.main} data-rendered-path={pathname}>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route
              path="/"
              element={
                <Suspense fallback={<HomeRouteFallback />}>
                  <HomePage />
                </Suspense>
              }
            />
            <Route path="/index.html" element={<Navigate to="/" replace />} />
            {/* Prerendered shells (acmm.html, ...) are audited by file name: same page as the clean URL. */}
            {HTML_ALIASES.map((name) => (
              <Route
                key={name}
                path={`/${name}.html`}
                element={<Navigate to={`/${name}`} replace />}
              />
            ))}
            <Route path="/status" element={<StatusPage />} />
            <Route path="/weekly" element={<Navigate to="/" replace />} />
            <Route path="/metrics" element={<MetricsPage />} />
            <Route path="/acmm" element={<AcmmPage />} />
            <Route path="/ai-health" element={<AiHealthPage />} />
            <Route path="/observability" element={<ObservabilityPage />} />
            <Route path="/shipped" element={<ShippedIndexPage />} />
            <Route path="/shipped/:slug" element={<ShippedStoryPage />} />
            <Route path="/work/chat-fills-forms" element={<WorkChatFillsFormsPage />} />
            <Route path="/designs" element={<DesignsIndexPage />} />
            <Route path="/designs/:slug" element={<DesignPage />} />
            {/* Fallback for edge router failure or local dev */}
            <Route path="/rialto/*" element={<Navigate to="/rialto/" replace />} />
            <Route path="/hospitality/*" element={<Navigate to="/hospitality/" replace />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </main>
      <Footer
        variant="rich"
        className={styles.footer}
        logo={<Text>MBE</Text>}
        columns={siteFooterColumns()}
        copyright={siteCopyright(CURRENT_YEAR)}
      />
    </div>
  );
}
