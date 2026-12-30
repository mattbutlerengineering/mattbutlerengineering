import "@mattbutlerengineering/rialto/styles";
import "./index.css";
import { StrictMode, Suspense, lazy, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter as buildRouter, Navigate, RouterProvider } from "react-router";
import { RialtoProvider, ErrorBoundary } from "@mattbutlerengineering/rialto";
import { AuthProvider } from "@mbe/auth/react";
import { QueryProvider } from "./providers/QueryProvider.js";
import { initSentry, handleErrorBoundary } from "@mbe/sentry/react";
import { ThemeContext, useThemeState } from "./hooks/use-theme";
import { App, CallbackRedirect } from "./App";
import { AuthConfigError } from "./components/AuthConfigError";
import { GuestSurface } from "./components/GuestSurface";
import { LoadingPage } from "./pages/LoadingPage";
import { RouteErrorPage } from "./components/error-page/RouteErrorPage.js";
import { RequireAdmin } from "./components/RequireAdmin";
import { validateAuthConfig } from "./constants/auth";
import { currentHostConfig, legacyPathRedirect } from "./lib/host-brand.js";
import { I18nextProvider } from "react-i18next";
import { localeRuntime, LocaleBridge } from "./i18n/runtime.js";
import { ToastLocaleOverride } from "./components/booking-widget/ToastLocaleOverride.js";
import { availabilityPath } from "./components/availability/availability-address.js";
import { FloorPlansRedirect } from "./components/availability/FloorPlansRedirect.js";
import { SetupRedirect } from "./components/availability/SetupRedirect.js";
import { NOT_FOUND_ROUTE_HANDLE } from "./hooks/useIsNotFoundRoute.js";
import { identitySheetRoutes } from "./resource-identity/identity-sheet-route.js";
import { installStaleChunkReload } from "./lib/reload-on-stale-chunk.js";

// Before anything lazy loads: a tab opened before a deploy must recover from dead chunk hashes.
installStaleChunkReload();

initSentry({
  appName: "hospitality",
  dsn: import.meta.env.VITE_SENTRY_DSN,
  environment: import.meta.env.MODE,
});

// Lazy-loaded route components — each becomes its own chunk
// The manager guard reads the venue context and team hooks, which the public
// landing must not download (#9976). It only renders under the signed-in
// layout, whose <Suspense> covers the load.
const RequireManager = lazy(() =>
  import("./components/RequireManager.js").then((m) => ({ default: m.RequireManager }))
);
const DashboardLayout = lazy(() =>
  import("./components/DashboardLayout.js").then((m) => ({
    default: m.DashboardLayout,
  }))
);
const OnboardingLayout = lazy(() =>
  import("./layouts/OnboardingLayout.js").then((m) => ({
    default: m.OnboardingLayout,
  }))
);
const TimelinePage = lazy(() =>
  import("./pages/TimelinePage.js").then((m) => ({ default: m.TimelinePage }))
);
const HomePage = lazy(() => import("./pages/HomePage.js").then((m) => ({ default: m.HomePage })));
const GroupCommandCenterPage = lazy(() =>
  import("./pages/GroupCommandCenterPage.js").then((m) => ({
    default: m.GroupCommandCenterPage,
  }))
);
const ActivityPage = lazy(() =>
  import("./pages/ActivityPage.js").then((m) => ({
    default: m.ActivityPage,
  }))
);
const ReservationsPage = lazy(() =>
  import("./pages/ReservationsPage.js").then((m) => ({
    default: m.ReservationsPage,
  }))
);
const GuestsPage = lazy(() =>
  import("./pages/GuestsPage.js").then((m) => ({ default: m.GuestsPage }))
);
const HostStandPage = lazy(() =>
  import("./pages/HostStandPage.js").then((m) => ({ default: m.HostStandPage }))
);
const WaitlistPage = lazy(() =>
  import("./pages/WaitlistPage.js").then((m) => ({ default: m.WaitlistPage }))
);
const EventsPage = lazy(() =>
  import("./pages/EventsPage.js").then((m) => ({ default: m.EventsPage }))
);
const EventRequestDetailPage = lazy(() =>
  import("./pages/EventRequestDetailPage.js").then((m) => ({ default: m.EventRequestDetailPage }))
);
const FloorPlansPage = lazy(() =>
  import("./pages/FloorPlansPage.js").then((m) => ({
    default: m.FloorPlansPage,
  }))
);
const MenusPage = lazy(() =>
  import("./pages/MenusPage.js").then((m) => ({ default: m.MenusPage }))
);
const FloorPlanEditorPage = lazy(() =>
  import("./pages/FloorPlanEditorPage.js").then((m) => ({
    default: m.FloorPlanEditorPage,
  }))
);
const BookingWidgetDemoPage = lazy(() =>
  import("./pages/BookingWidgetDemoPage.js").then((m) => ({
    default: m.BookingWidgetDemoPage,
  }))
);
const AvailabilityLayout = lazy(() =>
  import("./pages/AvailabilityLayout.js").then((m) => ({ default: m.AvailabilityLayout }))
);
const AvailabilityHubPage = lazy(() =>
  import("./pages/AvailabilityHubPage.js").then((m) => ({ default: m.AvailabilityHubPage }))
);
const BookingRulesRoute = lazy(() =>
  import("./components/availability/BookingRulesRoute.js").then((m) => ({
    default: m.BookingRulesRoute,
  }))
);
const AvailabilityHistoryRoute = lazy(() =>
  import("./components/availability/AvailabilityHistoryRoute.js").then((m) => ({
    default: m.AvailabilityHistoryRoute,
  }))
);
const AvailabilitySchedulesPage = lazy(() =>
  import("./pages/AvailabilitySchedulesPage.js").then((m) => ({
    default: m.AvailabilitySchedulesPage,
  }))
);
const AvailabilityExceptionsPage = lazy(() =>
  import("./pages/AvailabilityExceptionsPage.js").then((m) => ({
    default: m.AvailabilityExceptionsPage,
  }))
);
const AvailabilityBlocksPage = lazy(() =>
  import("./pages/AvailabilityBlocksPage.js").then((m) => ({
    default: m.AvailabilityBlocksPage,
  }))
);
const AvailabilityPage = lazy(() =>
  import("./pages/AvailabilityPage.js").then((m) => ({ default: m.AvailabilityPage }))
);
const AvailabilityExplainPage = lazy(() =>
  import("./pages/AvailabilityExplainPage.js").then((m) => ({
    default: m.AvailabilityExplainPage,
  }))
);
const AvailabilityWalkPage = lazy(() =>
  import("./pages/AvailabilityWalkPage.js").then((m) => ({ default: m.AvailabilityWalkPage }))
);
const AvailabilityGuidePage = lazy(() =>
  import("./pages/AvailabilityGuidePage.js").then((m) => ({ default: m.AvailabilityGuidePage }))
);
const TerminologyPage = lazy(() =>
  import("./pages/TerminologyPage.js").then((m) => ({ default: m.TerminologyPage }))
);
const ProfilePage = lazy(() =>
  import("./pages/ProfilePage.js").then((m) => ({ default: m.ProfilePage }))
);
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage.js").then((m) => ({ default: m.SettingsPage }))
);
const AdminPage = lazy(() =>
  import("./pages/AdminPage.js").then((m) => ({ default: m.AdminPage }))
);
const VenueOnboardingPage = lazy(() =>
  import("./pages/VenueOnboardingPage.js").then((m) => ({
    default: m.VenueOnboardingPage,
  }))
);
const PublicBookingPage = lazy(() =>
  import("./pages/PublicBookingPage.js").then((m) => ({
    default: m.PublicBookingPage,
  }))
);
const PublicBookingCheckoutPage = lazy(() =>
  import("./pages/PublicBookingCheckoutPage.js").then((m) => ({
    default: m.PublicBookingCheckoutPage,
  }))
);
const PublicMenusPage = lazy(() =>
  import("./pages/PublicMenusPage.js").then((m) => ({
    default: m.PublicMenusPage,
  }))
);
const PublicMenuPage = lazy(() =>
  import("./pages/PublicMenuPage.js").then((m) => ({
    default: m.PublicMenuPage,
  }))
);
const ManageReservationPage = lazy(() =>
  import("./pages/ManageReservationPage.js").then((m) => ({
    default: m.ManageReservationPage,
  }))
);
const ManageSlotAlertPage = lazy(() =>
  import("./pages/ManageSlotAlertPage.js").then((m) => ({
    default: m.ManageSlotAlertPage,
  }))
);
const ProposalPage = lazy(() =>
  import("./pages/ProposalPage.js").then((m) => ({ default: m.ProposalPage }))
);
const InvitePage = lazy(() =>
  import("./pages/InvitePage.js").then((m) => ({ default: m.InvitePage }))
);
const PublicFeedbackPage = lazy(() =>
  import("./pages/PublicFeedbackPage.js").then((m) => ({ default: m.PublicFeedbackPage }))
);
const ChatPage = lazy(() => import("./pages/ChatPage.js").then((m) => ({ default: m.ChatPage })));
const BriefingPage = lazy(() =>
  import("./pages/BriefingPage.js").then((m) => ({ default: m.BriefingPage }))
);
const NightSummaryPage = lazy(() =>
  import("./pages/NightSummaryPage.js").then((m) => ({ default: m.NightSummaryPage }))
);
const NotFoundPage = lazy(() =>
  import("./pages/NotFoundPage.js").then((m) => ({ default: m.NotFoundPage }))
);

// Validate auth config at startup — fail fast with a user-friendly error
const authConfigResult = validateAuthConfig();

// The app owns eat-sheet.com's root but lives under /hospitality elsewhere
// (#7709). On a root-served host, map a legacy /hospitality/* URL (older email
// links, asset-base-relative hrefs) onto its in-app path before the router
// reads the location.
const HOST = currentHostConfig();
const legacyPath = legacyPathRedirect(window.location.pathname, HOST.basename);
if (legacyPath !== null) {
  window.history.replaceState(
    window.history.state,
    "",
    legacyPath + window.location.search + window.location.hash
  );
}

/**
 * Holds the route table and builds a new router on each mount: the shell can
 * mount this app more than once (ADR-084). The name is the one the route-table
 * guards parse for.
 */
const createBrowserRouter =
  (...args: Parameters<typeof buildRouter>) =>
  () =>
    buildRouter(...args);

/**
 * Uses createBrowserRouter (React Router v7 recommended API) instead of
 * BrowserRouter to ensure basename is correctly applied on deep links.
 * BrowserRouter had a bug where initial page loads didn't strip the basename,
 * causing "No routes matched" warnings and catch-all redirects.
 */
/**
 * Route tree: callback is outside DashboardLayout (no sidebar/nav needed).
 * All other routes are inside DashboardLayout. The catch-all lives inside
 * DashboardLayout so it doesn't compete with the pathless layout route —
 * React Router v7 can misroute when pathless layouts and named routes
 * coexist at the same level.
 *
 * Index route: TimelinePage (was HomePage/Dashboard).
 * Dashboard moves to /dashboard.
 * /availability/map and /setup redirect to the Availability hub; /setup/hours to /availability.
 */
const createRouter = createBrowserRouter(
  [
    // Hide-the-text identity sheet: dev server only, no route or chunk in a production build
    ...(import.meta.env.DEV ? identitySheetRoutes() : []),
    // Public booking page — no auth, accessible without login
    {
      path: "book/:venueSlug",
      errorElement: <RouteErrorPage />,
      element: (
        <GuestSurface>
          <Suspense fallback={<LoadingPage />}>
            <PublicBookingPage />
          </Suspense>
        </GuestSurface>
      ),
    },
    // Hosted deposit checkout for resuming a held booking (#13694)
    {
      path: "book/:venueSlug/checkout",
      errorElement: <RouteErrorPage />,
      element: (
        <GuestSurface>
          <Suspense fallback={<LoadingPage />}>
            <PublicBookingCheckoutPage />
          </Suspense>
        </GuestSurface>
      ),
    },
    // Short share link for the same public page (#12537); `book/:venueSlug` keeps working
    {
      path: "v/:venueSlug",
      errorElement: <RouteErrorPage />,
      element: (
        <GuestSurface>
          <Suspense fallback={<LoadingPage />}>
            <PublicBookingPage />
          </Suspense>
        </GuestSurface>
      ),
    },
    // Public menus — no auth, same guest surface as the booking page
    {
      path: "menu/:venueSlug",
      errorElement: <RouteErrorPage />,
      element: (
        <GuestSurface>
          <Suspense fallback={<LoadingPage />}>
            <PublicMenusPage />
          </Suspense>
        </GuestSurface>
      ),
    },
    {
      path: "menu/:venueSlug/:menuSlug",
      errorElement: <RouteErrorPage />,
      element: (
        <GuestSurface>
          <Suspense fallback={<LoadingPage />}>
            <PublicMenuPage />
          </Suspense>
        </GuestSurface>
      ),
    },
    {
      path: "reservations/manage",
      errorElement: <RouteErrorPage />,
      element: (
        <GuestSurface>
          <Suspense fallback={<LoadingPage />}>
            <ManageReservationPage />
          </Suspense>
        </GuestSurface>
      ),
    },
    {
      path: "slot-alerts/manage",
      errorElement: <RouteErrorPage />,
      element: (
        <GuestSurface>
          <Suspense fallback={<LoadingPage />}>
            <ManageSlotAlertPage />
          </Suspense>
        </GuestSurface>
      ),
    },
    {
      path: "i/:token",
      errorElement: <RouteErrorPage />,
      element: (
        <GuestSurface>
          <Suspense fallback={<LoadingPage />}>
            <InvitePage />
          </Suspense>
        </GuestSurface>
      ),
    },
    {
      path: "p/:token",
      errorElement: <RouteErrorPage />,
      element: (
        <GuestSurface>
          <Suspense fallback={<LoadingPage />}>
            <ProposalPage />
          </Suspense>
        </GuestSurface>
      ),
    },
    {
      path: "feedback/:token",
      errorElement: <RouteErrorPage />,
      element: (
        <GuestSurface>
          <Suspense fallback={<LoadingPage />}>
            <PublicFeedbackPage />
          </Suspense>
        </GuestSurface>
      ),
    },
    {
      element: <App />,
      errorElement: <RouteErrorPage />,
      children: [
        { path: "callback", element: <CallbackRedirect /> },
        {
          path: "onboarding",
          element: (
            <Suspense fallback={<LoadingPage />}>
              <OnboardingLayout />
            </Suspense>
          ),
          children: [
            {
              index: true,
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <VenueOnboardingPage />
                </Suspense>
              ),
            },
          ],
        },
        {
          element: (
            <Suspense fallback={<LoadingPage />}>
              <DashboardLayout />
            </Suspense>
          ),
          children: [
            {
              // Index: Timeline is the default landing page in operational mode.
              // DashboardLayout redirects to the Availability hub for new venues or /timeline for operational ones.
              index: true,
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <TimelinePage />
                </Suspense>
              ),
            },
            {
              path: "timeline",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <TimelinePage />
                </Suspense>
              ),
            },
            {
              path: "dashboard",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <HomePage />
                </Suspense>
              ),
            },
            {
              path: "group",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <GroupCommandCenterPage />
                </Suspense>
              ),
            },
            {
              path: "activity",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <ActivityPage />
                </Suspense>
              ),
            },
            {
              path: "reservations",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <ReservationsPage />
                </Suspense>
              ),
            },
            {
              path: "guests",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <GuestsPage />
                </Suspense>
              ),
            },
            {
              path: "host",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <HostStandPage />
                </Suspense>
              ),
            },
            {
              path: "waitlist",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <WaitlistPage />
                </Suspense>
              ),
            },
            {
              path: "events",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <EventsPage />
                </Suspense>
              ),
            },
            {
              path: "events/:id",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <EventRequestDetailPage />
                </Suspense>
              ),
            },
            {
              path: "briefing",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <BriefingPage />
                </Suspense>
              ),
            },
            {
              path: "night",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <NightSummaryPage />
                </Suspense>
              ),
            },
            {
              // Moved under Availability (#9944 S3): old links land on the same plan there.
              path: "floor-plans",
              element: <FloorPlansRedirect />,
            },
            {
              path: "floor-plans/:id",
              element: <FloorPlansRedirect />,
            },
            {
              // One child route per job (availability-hub). The hub is the index; today's page
              // is mounted at `calendar` until each view that replaces it lands.
              path: "availability",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <AvailabilityLayout />
                </Suspense>
              ),
              children: [
                {
                  index: true,
                  element: (
                    <Suspense fallback={<LoadingPage />}>
                      <AvailabilityHubPage />
                    </Suspense>
                  ),
                },
                {
                  path: "booking-rules",
                  element: (
                    <Suspense fallback={<LoadingPage />}>
                      <BookingRulesRoute />
                    </Suspense>
                  ),
                },
                {
                  path: "history",
                  element: (
                    <Suspense fallback={<LoadingPage />}>
                      <AvailabilityHistoryRoute />
                    </Suspense>
                  ),
                },
                {
                  path: "calendar",
                  element: (
                    <Suspense fallback={<LoadingPage />}>
                      <AvailabilityPage />
                    </Suspense>
                  ),
                },
                {
                  // Concept 1 (ADR-041): default 7-day weekly schedule + alternates + Compare services.
                  path: "schedules",
                  element: (
                    <RequireManager redirectTo={availabilityPath({ view: "hub" })}>
                      <Suspense fallback={<LoadingPage />}>
                        <AvailabilitySchedulesPage />
                      </Suspense>
                    </RequireManager>
                  ),
                },
                {
                  // Concept 2 (ADR-041): closed, different_hours, use_schedule + holidays.
                  path: "exceptions",
                  element: (
                    <Suspense fallback={<LoadingPage />}>
                      <AvailabilityExceptionsPage />
                    </Suspense>
                  ),
                },
                {
                  // Concept 3 (ADR-041): venue, service, channel, section & table blocks.
                  path: "blocks",
                  element: (
                    <Suspense fallback={<LoadingPage />}>
                      <AvailabilityBlocksPage />
                    </Suspense>
                  ),
                },
                {
                  // Legacy redirect (ADR-041 §7 Stage 6)
                  path: "hours",
                  element: <Navigate to={availabilityPath({ view: "schedules" })} replace />,
                },
                {
                  // Legacy redirect (ADR-041 §7 Stage 6)
                  path: "seasonal",
                  element: <Navigate to={availabilityPath({ view: "schedules" })} replace />,
                },
                {
                  path: "seasonal/new",
                  element: <Navigate to={availabilityPath({ view: "schedules" })} replace />,
                },
                {
                  path: "seasonal/compare",
                  element: (
                    <Navigate
                      to={`${availabilityPath({ view: "schedules" })}?view=compare`}
                      replace
                    />
                  ),
                },
                {
                  path: "seasonal/:scheduleId",
                  element: <Navigate to={availabilityPath({ view: "schedules" })} replace />,
                },
                {
                  // An editor's list: a Host who loads it lands on the hub.
                  path: "floor-plans",
                  element: (
                    <RequireManager redirectTo={availabilityPath({ view: "hub" })}>
                      <Suspense fallback={<LoadingPage />}>
                        <FloorPlansPage />
                      </Suspense>
                    </RequireManager>
                  ),
                },
                {
                  path: "floor-plans/:id",
                  element: (
                    <RequireManager redirectTo={availabilityPath({ view: "hub" })}>
                      <Suspense fallback={<LoadingPage />}>
                        <FloorPlanEditorPage />
                      </Suspense>
                    </RequireManager>
                  ),
                },
                {
                  // Legacy redirect (ADR-041 §7 Stage 6)
                  path: "special-dates",
                  element: <Navigate to={availabilityPath({ view: "exceptions" })} replace />,
                },
                {
                  // Legacy redirect (ADR-041 §7 Stage 6)
                  path: "closures",
                  element: <Navigate to={availabilityPath({ view: "blocks" })} replace />,
                },
                {
                  // Read by a Host too: the trace is read-only.
                  path: "explain",
                  element: (
                    <Suspense fallback={<LoadingPage />}>
                      <AvailabilityExplainPage />
                    </Suspense>
                  ),
                },
                {
                  // Read by a Host too: the walk is read-only (ADR-043).
                  path: "explain/walk",
                  element: (
                    <Suspense fallback={<LoadingPage />}>
                      <AvailabilityWalkPage />
                    </Suspense>
                  ),
                },
                {
                  // The retired Availability map (#10032): old links land on the hub.
                  path: "map",
                  element: <Navigate to={availabilityPath({ view: "hub" })} replace />,
                },
              ],
            },
            {
              // How availability works: a staff guide, outside the Availability layout.
              path: "help/availability",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <AvailabilityGuidePage />
                </Suspense>
              ),
            },
            {
              // What the dashboard's words mean, built from the glossary modules (#10031).
              path: "terminology",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <TerminologyPage />
                </Suspense>
              ),
            },
            {
              path: "menus",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <MenusPage />
                </Suspense>
              ),
            },
            {
              path: "menus/:menuId",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <MenusPage />
                </Suspense>
              ),
            },
            {
              path: "booking-widget",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <BookingWidgetDemoPage />
                </Suspense>
              ),
            },
            {
              path: "chat",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <ChatPage />
                </Suspense>
              ),
            },
            {
              path: "profile",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <ProfilePage />
                </Suspense>
              ),
            },
            {
              path: "settings",
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <SettingsPage />
                </Suspense>
              ),
            },
            {
              path: "admin",
              element: (
                <RequireAdmin>
                  <Suspense fallback={<LoadingPage />}>
                    <AdminPage />
                  </Suspense>
                </RequireAdmin>
              ),
            },
            {
              // Venue Setup became the Availability map (#8864), retired into the hub (#10032).
              path: "setup",
              element: <SetupRedirect />,
            },
            {
              path: "setup/hours",
              element: <Navigate to={availabilityPath({ view: "hub" })} replace />,
            },
            {
              // The handle lets App show a signed-out visitor this page, not the sign-in gate (#9990).
              path: "*",
              handle: NOT_FOUND_ROUTE_HANDLE,
              element: (
                <Suspense fallback={<LoadingPage />}>
                  <NotFoundPage />
                </Suspense>
              ),
            },
          ],
        },
      ],
    },
  ],
  { basename: HOST.basename }
);

/**
 * Feeds the theme state that `<RialtoProvider persistTheme>` owns (storage
 * key, live OS tracking) into this app's ThemeContext. Must render inside
 * the provider.
 */
function ThemeBridge({ children }: { children: ReactNode }) {
  const themeState = useThemeState();
  return <ThemeContext.Provider value={themeState}>{children}</ThemeContext.Provider>;
}

/** App text (i18next) and Rialto's built-in text follow the same locale. */
function LocaleProviders({ children }: { children: ReactNode }) {
  return (
    <I18nextProvider i18n={localeRuntime.i18n}>
      <LocaleBridge>{children}</LocaleBridge>
    </I18nextProvider>
  );
}

function Root({ router }: { readonly router: ReturnType<typeof createRouter> }) {
  if (!authConfigResult.valid) {
    return (
      <RialtoProvider persistTheme>
        <LocaleProviders>
          <ThemeBridge>
            <AuthConfigError missing={authConfigResult.missing} />
          </ThemeBridge>
        </LocaleProviders>
      </RialtoProvider>
    );
  }

  return (
    <RialtoProvider persistTheme>
      <LocaleProviders>
        <ThemeBridge>
          <ToastLocaleOverride>
            <ErrorBoundary onError={handleErrorBoundary}>
              <AuthProvider config={authConfigResult.config}>
                <QueryProvider>
                  <RouterProvider router={router} />
                </QueryProvider>
              </AuthProvider>
            </ErrorBoundary>
          </ToastLocaleOverride>
        </ThemeBridge>
      </LocaleProviders>
    </RialtoProvider>
  );
}

export function mountApp(element: HTMLElement): () => void {
  let router: ReturnType<typeof createRouter> | undefined;
  let root: ReturnType<typeof createRoot> | undefined;
  let unmounted = false;
  // Resolve the locale before first paint so text never flashes from en-US.
  // bootLocale never rejects; a failed load just stays in en-US.
  void localeRuntime.bootLocale().then(() => {
    if (unmounted) return;
    router = createRouter();
    root = createRoot(element);
    root.render(
      <StrictMode>
        <Root router={router} />
      </StrictMode>
    );
  });
  return () => {
    unmounted = true;
    root?.unmount();
    router?.dispose();
  };
}

// Inside the shell (ADR-084) the shell calls `mountApp`; a standalone page mounts itself.
if (!window.__mbeHost) {
  mountApp(document.getElementById("root")!);
}
