import { useRef, useEffect, useState } from "react";
import { useParams, useSearchParams, useLocation, Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  PublicReservationSourceSchema,
  type ClaimSlotAlertResponse,
  type ReservationSource,
} from "@mbe/types";
import { EmptyState, Button, ContentReveal, Text } from "@mattbutlerengineering/rialto";
import {
  BookingWidget,
  WidgetLocaleScope,
  VenueThemeScope,
  hasOperatingHours,
} from "../components/booking-widget/index.js";
import {
  GuestConciergeTrigger,
  useBookingPrefill,
} from "../components/booking-widget/GuestConciergeTrigger.js";
import { usePublicApiClient } from "../hooks/usePublicApiClient.js";
import { useBookingStepCounts } from "../hooks/useBookingStepCounts.js";
import { useDocumentTitle } from "../hooks/useDocumentTitle.js";
import styles from "./PublicBookingPage.module.css";
import { homeUrl } from "../lib/host-brand.js";
import { PageHeader } from "../components/PageHeader.js";
import { mayLoadLater } from "../components/error-page/load-failure.js";
import { TryAgainPage } from "../components/error-page/TryAgainPage.js";
import { VenueHero } from "../components/venue-site/VenueHero.js";
import { addDays, getLocalDate } from "../components/venue-site/openNow.js";
import { FloorPlanPeek } from "../components/floor-plan/FloorPlanPeek.js";
import { startDemoSession } from "../lib/demo-session.js";

const BASE_URL = import.meta.env.VITE_API_URL ?? "";

// A guest arriving from an external link (email, social bio, QR code) has no
// browser history to go back to — window.history.back() on an empty stack
// lands them on about:blank. Fall back to a real, navigable link in that case.
//
// This must be a PUBLIC page. /hospitality is the authenticated staff dashboard
// (main.tsx routes its index through DashboardLayout), so sending a guest there
// swaps one dead end for an Auth0 login wall they have no account for. The
// serving host's root is the destination: the marketing site on
// mattbutlerengineering.com, the eat-sheet landing on eat-sheet.com (#7709),
// which serves nothing else. Derived from the host, never a fixed domain.
const FALLBACK_HOME_URL = homeUrl();

/** The guest's page locale is the widget's own (stored choice, else browser) — never the dashboard's. */
export function PublicBookingPage() {
  return (
    <WidgetLocaleScope>
      <PublicBookingPageContent />
    </WidgetLocaleScope>
  );
}

function PublicBookingPageContent() {
  const { t } = useTranslation();
  const { venueSlug: routeSlug } = useParams<{ venueSlug: string }>();
  const [demoSlug, setDemoSlug] = useState<string | undefined>();
  useEffect(() => {
    if (routeSlug !== "demo") return;
    let cancelled = false;
    void startDemoSession(BASE_URL)
      .then((session) => {
        if (!cancelled) setDemoSlug(session.slug);
      })
      .catch(() => {
        if (!cancelled) setDemoSlug("");
      });
    return () => {
      cancelled = true;
    };
  }, [routeSlug]);
  const venueSlug = routeSlug === "demo" ? demoSlug : routeSlug;
  // The Regulars Club invite links here with `?member=<signed token>` (#9627);
  // time-based waitlist SMS offers link here with `?waitlistClaim=<token>` (#10480);
  // cancellation backfill alerts link here with `?claim=<token>` (#12877).
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const claimedSlotAlert =
    (location.state as { claimedSlotAlert?: ClaimSlotAlertResponse } | null)?.claimedSlotAlert ??
    undefined;
  const memberToken = searchParams.get("member") || undefined;
  const waitlistClaimToken = searchParams.get("waitlistClaim") || undefined;
  const slotAlertClaimToken = searchParams.get("claim") || undefined;
  const rawSource = searchParams.get("src") ?? searchParams.get("source");
  const parsedSource = rawSource ? PublicReservationSourceSchema.safeParse(rawSource) : null;
  // Verified token flows take precedence over untrusted ?src= query params (#12879).
  const isClaimingOffer = Boolean(waitlistClaimToken || slotAlertClaimToken || claimedSlotAlert);
  const bookingSource: ReservationSource = isClaimingOffer
    ? "waitlist_backfill"
    : memberToken
      ? "regulars_club"
      : parsedSource?.success
        ? parsedSource.data
        : "direct";
  // Guests resolve the venue through the unauthenticated by-slug read
  // (getBySlug -> /api/v1/venues/by-slug/:slug), the endpoint dedicated to
  // public booking URLs. It returns a curated PublicVenue projection —
  // including the id the booking widget needs for its venue-scoped calls —
  // which the deposit-only public config endpoint deliberately withholds
  // (#4022). The public client attaches no access token.
  const publicApiClient = usePublicApiClient({ baseUrl: BASE_URL, maxRetries: 0 });
  const countStep = useBookingStepCounts(publicApiClient, venueSlug);

  // Tracks the widget's currently-held (not yet confirmed) reservation slot,
  // updated via BookingWidget's onHoldChange — see the pagehide handler below.
  const activeHoldRef = useRef<{ holdId: string; sessionId: string | null } | null>(null);
  const { prefill, applySlotChip } = useBookingPrefill(searchParams);
  const [liveCriteria, setLiveCriteria] = useState<{ date: string; partySize: number } | null>(
    null
  );

  const {
    data: venue,
    isPending,
    error,
    refetch,
  } = useQuery({
    queryKey: ["publicVenueBySlug", venueSlug],
    queryFn: async () => {
      if (!venueSlug) throw new Error("No venue specified.");
      return publicApiClient.venues.getBySlug(venueSlug);
    },
    enabled: !!venueSlug,
    retry: false,
  });

  // Optional extra: a failed menus request just means no link, never a broken booking page.
  const { data: menus } = useQuery({
    queryKey: ["publicMenus", venueSlug],
    queryFn: () => publicApiClient.menus.listPublic(venueSlug as string),
    enabled: !!venueSlug,
    retry: false,
  });

  // Optional extra: a failed config request just means stock rialto — never a broken booking
  // page. The page waits for it to settle so VenueHero cannot push the widget down (#12584). Brand Match (#11823): the venue's theme, if any, lives on this payload (not
  // the by-slug projection above), the same one BookingWidget fetches internally for deposits.
  const {
    data: venueConfig,
    isLoading: isConfigLoading,
    isFetched: isConfigFetched,
  } = useQuery({
    queryKey: ["publicVenueConfig", venueSlug],
    queryFn: () => publicApiClient.venues.getPublicConfig(venueSlug as string),
    enabled: !!venueSlug,
    retry: false,
  });

  // Optional extra, opt-in per venue (#12538): only asked for when the public profile says so, so
  // venues that have not opted in never trigger the request. A failure just means no peek.
  const { data: floorPlanPeek } = useQuery({
    queryKey: ["publicFloorPlanPeek", venueSlug],
    queryFn: () => publicApiClient.availability.getPublicFloorPlanPeek(venueSlug as string),
    enabled: !!venueSlug && venueConfig?.profile?.showFloorPlan === true,
    retry: false,
  });

  // Special hours and closures, so the open-now chip shows the hours the venue really keeps. From
  // yesterday (its shift may run past midnight) through the week the chip looks ahead.
  const { data: realHours } = useQuery({
    queryKey: ["publicVenueOpenHours", venueSlug],
    queryFn: async () => {
      const today = getLocalDate(new Date(), venue!.ianaTimezone);
      if (!today) return {};
      const days = await publicApiClient.availability.getOpenHours(venueSlug as string, {
        from: addDays(today, -1),
        to: addDays(today, 7),
      });
      return Object.fromEntries(days.map((d) => [d.date, d.windows] as const));
    },
    enabled: !!venueSlug && !!venue,
  });

  // The default title (venue still resolving, or a not-found slug) distinguishes this guest
  // surface from a staff-sounding "Dashboard" tab (#4973).
  useDocumentTitle(
    venue
      ? t("publicBooking.venueDocumentTitle", { venue: venue.name })
      : t("publicBooking.documentTitle")
  );

  // Release the active hold when the guest closes/navigates away before
  // confirming — a `pagehide` handler firing a `DELETE` (release is DELETE,
  // never POST — `sendBeacon` only sends POST, which is why the previous
  // implementation never actually released anything; see #4978).
  // `keepalive: true` lets the request outlive the unloading page, which is
  // why this is a raw `fetch` rather than `api.holds.releaseForVenue` —
  // @mbe/api-client has no keepalive seam. The URL is the slug-scoped public
  // route (#4487); the authenticated /api/v1/holds would 401 here.
  useEffect(() => {
    if (!venueSlug) return undefined;

    const releaseActiveHold = () => {
      const activeHold = activeHoldRef.current;
      if (!activeHold) return;
      activeHoldRef.current = null;
      fetch(`${BASE_URL}/public/v1/venues/${venueSlug}/holds/${activeHold.holdId}`, {
        method: "DELETE",
        keepalive: true,
        headers: activeHold.sessionId ? { "x-session-id": activeHold.sessionId } : undefined,
      }).catch(() => undefined);
    };

    const handlePageHide = () => {
      releaseActiveHold();
    };

    window.addEventListener("pagehide", handlePageHide);
    return () => window.removeEventListener("pagehide", handlePageHide);
  }, [venueSlug]);

  // SPA Back/navigation unmounts this page without firing pagehide, which
  // used to leave the table hold until it expired. StrictMode remounts
  // immediately, so the timeout only releases when the page stays gone.
  const pageAliveRef = useRef(false);
  const venueSlugRef = useRef(venueSlug);
  const releaseTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!venueSlug) return undefined;
    venueSlugRef.current = venueSlug;
    pageAliveRef.current = true;
    if (releaseTimerRef.current !== null) {
      window.clearTimeout(releaseTimerRef.current);
      releaseTimerRef.current = null;
    }
    return () => {
      pageAliveRef.current = false;
      const hold = activeHoldRef.current;
      const slugAtCleanup = venueSlug;
      releaseTimerRef.current = window.setTimeout(() => {
        releaseTimerRef.current = null;
        if (!hold) return;
        const remountedSameVenue =
          pageAliveRef.current &&
          venueSlugRef.current === slugAtCleanup &&
          activeHoldRef.current?.holdId === hold.holdId;
        if (remountedSameVenue) return;
        if (activeHoldRef.current?.holdId === hold.holdId) activeHoldRef.current = null;
        fetch(`${BASE_URL}/public/v1/venues/${slugAtCleanup}/holds/${hold.holdId}`, {
          method: "DELETE",
          keepalive: true,
          headers: hold.sessionId ? { "x-session-id": hold.sessionId } : undefined,
        }).catch(() => undefined);
      }, 0);
    };
  }, [venueSlug]);

  // Branded, deliberately generic not-found. The raw transport error carries
  // the internal endpoint path (e.g. "GET /api/v1/venues/by-slug/... failed: 404")
  // and must never be surfaced to the guest.
  const renderNotFound = () => {
    // An empty history stack (history.length <= 1) means the guest arrived
    // directly — history.back() would strand them on about:blank. Offer a
    // real navigable link instead of a JS-only back action in that case.
    const canGoBack = window.history.length > 1;
    return (
      <main
        className={`${styles.page} ${venueConfig?.settings?.guestBotEnabled === true ? styles.withConciergeClearance : ""}`}
      >
        <div className={styles.errorCenter}>
          <EmptyState
            variant="elevated"
            headingLevel={1}
            heading={t("publicBooking.notFoundHeading")}
            description={t("publicBooking.notFoundDescription")}
            action={
              canGoBack ? (
                <Button variant="primary" onClick={() => window.history.back()}>
                  {t("publicBooking.goBack")}
                </Button>
              ) : (
                <a className={styles.notFoundLink} href={FALLBACK_HOME_URL}>
                  {t("publicBooking.homeLink")}
                </a>
              )
            }
          />
        </div>
      </main>
    );
  };

  if (routeSlug === "demo" && !venueSlug) {
    return (
      <main className={styles.page}>
        <Text>{t("publicBooking.tagline")}</Text>
      </main>
    );
  }
  if (!venueSlug) return renderNotFound();

  // Only the first config request holds the page: a failed one goes back to loading when it
  // refetches on reconnect, and that must not unmount a half-filled booking widget.
  if (isPending || (isConfigLoading && !isConfigFetched)) {
    return (
      <main
        className={`${styles.page} ${venueConfig?.settings?.guestBotEnabled === true ? styles.withConciergeClearance : ""}`}
      >
        <header className={styles.header}>
          <PageHeader title={t("publicBooking.loading")} />
        </header>
      </main>
    );
  }

  // A failed refresh leaves the loaded page, and the booking typed into it, alone.
  if (!venue) {
    if (!mayLoadLater(error)) return renderNotFound();
    return (
      <main className={styles.page}>
        <TryAgainPage error={error} onRetry={() => void refetch()} />
      </main>
    );
  }

  return (
    <VenueThemeScope theme={venueConfig?.theme}>
      <main
        className={`${styles.page} ${venueConfig?.settings?.guestBotEnabled === true ? styles.withConciergeClearance : ""}`}
      >
        {/* One grid, booking first in the DOM: a phone (and the tab order) reaches the calendar
            straight after the venue name; from 1025px the details sit beside the booking column. */}
        <ContentReveal className={styles.layout}>
          <header className={styles.intro} data-region="intro">
            <PageHeader
              title={venue.name}
              description={
                <>
                  <Text variant="body" color="secondary" className={styles.tagline}>
                    {t("publicBooking.tagline")}
                  </Text>
                  {menus && menus.length > 0 ? (
                    <Text variant="body">
                      <Link className={styles.menuLink} to={`/menu/${venueSlug}`} viewTransition>
                        {t("publicMenu.viewMenu")}
                      </Link>
                    </Text>
                  ) : null}
                </>
              }
            />
          </header>

          <div className={styles.booking} data-region="booking">
            <BookingWidget
              venueId={venue.id}
              venueSlug={venue.slug}
              apiBaseUrl={BASE_URL}
              hasOperatingHours={hasOperatingHours(venue.operatingHours)}
              maxPartySize={venue.settings?.maxPartySize}
              phone={venue.phone}
              venueTimezone={venue.ianaTimezone}
              memberToken={memberToken}
              waitlistClaimToken={waitlistClaimToken}
              bookingSource={bookingSource}
              slotAlertClaimToken={slotAlertClaimToken}
              claimedSlotAlert={claimedSlotAlert}
              prefill={prefill}
              initialVenueConfig={venueConfig}
              onSearchCriteriaChange={setLiveCriteria}
              // An offer link skips steps, so its visits would make the counts mislead (ADR-103).
              onStepReached={isClaimingOffer ? undefined : countStep}
              onHoldChange={(info) => {
                activeHoldRef.current = info;
              }}
            />
          </div>

          <div className={styles.details} data-region="details">
            <VenueHero
              dateOverrides={realHours ?? null}
              name={venue.name}
              profile={venueConfig?.profile}
              operatingHours={venue.operatingHours}
              ianaTimezone={venue.ianaTimezone}
            />
            {floorPlanPeek?.enabled && floorPlanPeek.tables.length > 0 ? (
              <FloorPlanPeek tables={floorPlanPeek.tables} />
            ) : null}
          </div>
        </ContentReveal>

        <footer className={styles.footer}>
          <Text variant="caption" color="tertiary" align="center">
            {t("publicBooking.poweredBy")}
          </Text>
        </footer>

        <GuestConciergeTrigger
          enabled={venueConfig?.settings?.guestBotEnabled === true}
          venueSlug={venue.slug}
          venueName={venue.name}
          apiBaseUrl={BASE_URL}
          onSelectSlotChip={applySlotChip}
          defaultDate={liveCriteria?.date ?? prefill?.date}
          defaultPartySize={liveCriteria?.partySize ?? prefill?.partySize}
        />
      </main>
    </VenueThemeScope>
  );
}
