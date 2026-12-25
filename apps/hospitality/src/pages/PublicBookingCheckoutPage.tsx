import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ApiClientError } from "@mbe/api-client";
import type { DepositConfig, DepositIntentType, Reservation, ReservationHold } from "@mbe/types";
import { quoteDeposit } from "@mbe/cancellation-policy";
import { Card, ContentReveal, EmptyState, Stack, Text } from "@mattbutlerengineering/rialto";
import {
  ConfirmationView,
  VenueThemeScope,
  WidgetLocaleScope,
} from "../components/booking-widget/index.js";
import {
  GuestDetailsForm,
  type GuestDetails,
} from "../components/booking-widget/GuestDetailsForm.js";
import { PaymentStep } from "../components/booking-widget/PaymentStep.js";
import { confirmBody } from "../components/booking-widget/useBookingFlow.js";
import { effectiveDepositPolicy } from "../components/booking-widget/effectiveDepositPolicy.js";
import { useDepositCancellationTerms } from "../components/booking-widget/formatDepositCancellationTerms.js";
import { PageHeader } from "../components/PageHeader.js";
import { useDocumentTitle } from "../hooks/useDocumentTitle.js";
import { usePublicApiClient } from "../hooks/usePublicApiClient.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { homeUrl, manageReservationUrl } from "../lib/host-brand.js";
import styles from "./PublicBookingPage.module.css";

const BASE_URL = import.meta.env.VITE_API_URL ?? "";
const FALLBACK_HOME_URL = homeUrl();
const STORAGE_PREFIX = "mbe:checkout-session:";
const PAYMENT_CONFIRM_DELAYS_MS = [0, 500, 1000, 2000, 3000] as const;

function readSessionFragment(hash: string): string | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw) return null;
  const value = new URLSearchParams(raw).get("session")?.trim();
  return value ? value : null;
}

function getSessionStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function readStoredSession(holdId: string): string | null {
  return getSessionStorage()?.getItem(`${STORAGE_PREFIX}${holdId}`) ?? null;
}

function tryStorage(action: (storage: Storage) => void): boolean {
  const storage = getSessionStorage();
  if (!storage) return false;
  try {
    action(storage);
    return true;
  } catch {
    return false;
  }
}

function writeStoredSession(holdId: string, sessionId: string): boolean {
  return tryStorage((storage) => storage.setItem(`${STORAGE_PREFIX}${holdId}`, sessionId));
}

function clearStoredSession(holdId: string): boolean {
  return tryStorage((storage) => storage.removeItem(`${STORAGE_PREFIX}${holdId}`));
}

/**
 * Hosted deposit-checkout route (`/book/:venueSlug/checkout?holdId=...#session=...`) for resuming
 * a held booking (#13694). The hold session capability token rides in the URL fragment, is copied
 * into sessionStorage, and is immediately stripped from the URL via `history.replaceState`.
 */
export function PublicBookingCheckoutPage({
  stripePublishableKey,
}: {
  stripePublishableKey?: string;
} = {}) {
  return (
    <WidgetLocaleScope>
      <PublicBookingCheckoutContent stripePublishableKey={stripePublishableKey} />
    </WidgetLocaleScope>
  );
}

function PublicBookingCheckoutContent({
  stripePublishableKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY ?? "",
}: {
  stripePublishableKey?: string;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { venueSlug } = useParams<{ venueSlug: string }>();
  const [searchParams] = useSearchParams();
  const holdId = searchParams.get("holdId")?.trim() || null;

  const [holdExpiresAt, setHoldExpiresAt] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [existingIntent, setExistingIntent] = useState<{
    holdId: string;
    clientSecret: string;
    intentType: DepositIntentType;
  } | null>(null);
  // A hold stores no contact, so a venue that requires one has it collected here, before the card
  // is authorised: the confirm that follows payment is refused without it (#13792).
  const [guestDetails, setGuestDetails] = useState<GuestDetails | undefined>();
  const [detailsSubmitted, setDetailsSubmitted] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [finalizeError, setFinalizeError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<{
    reservation: Reservation;
    manageToken?: string;
    paymentIntentId: string;
    hold: ReservationHold;
  } | null>(null);
  const confirmingRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const sessionFromHash = holdId ? readSessionFragment(location.hash) : null;
  const sessionId = holdId ? (sessionFromHash ?? readStoredSession(holdId)) : null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Copy `#session=` to sessionStorage and strip the fragment so the capability token never
  // lingers in browser history or outbound referrers.
  useEffect(() => {
    if (!holdId || !sessionFromHash) return;
    writeStoredSession(holdId, sessionFromHash);
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${window.location.search}`
    );
  }, [holdId, sessionFromHash]);

  const publicApiClient = usePublicApiClient({ baseUrl: BASE_URL, maxRetries: 0 });
  const api = useMemo(() => {
    if (sessionId) {
      publicApiClient.holds.setSessionId(sessionId);
    }
    return publicApiClient;
  }, [publicApiClient, sessionId]);

  const {
    data: venue,
    isLoading: isVenueLoading,
    error: venueError,
  } = useQuery({
    queryKey: ["publicVenueBySlug", venueSlug],
    queryFn: () => api.venues.getBySlug(venueSlug as string),
    enabled: Boolean(venueSlug),
    retry: false,
  });

  const {
    data: venueConfig,
    isLoading: isConfigLoading,
    isFetched: isConfigFetched,
    error: configError,
  } = useQuery({
    queryKey: ["publicVenueConfig", venueSlug],
    queryFn: () => api.venues.getPublicConfig(venueSlug as string),
    enabled: Boolean(venueSlug),
    retry: false,
  });

  const {
    data: hold,
    isLoading: isHoldLoading,
    error: holdError,
  } = useQuery({
    queryKey: ["publicCheckoutHold", venueSlug, holdId, sessionId],
    queryFn: () => api.holds.getForVenue(venueSlug as string, holdId as string),
    enabled: Boolean(venueSlug && holdId && sessionId && !confirmed),
    retry: false,
  });

  const activeHold = confirmed?.hold ?? hold;

  useDocumentTitle(
    venue
      ? t("publicBooking.checkout.venueDocumentTitle", { venue: venue.name })
      : t("publicBooking.checkout.documentTitle")
  );

  const effectiveExpiresAt = holdExpiresAt ?? hold?.expiresAt ?? null;
  useEffect(() => {
    if (!effectiveExpiresAt || confirmed) return undefined;
    const remainingMs = new Date(effectiveExpiresAt).getTime() - Date.now();
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, remainingMs));
    return () => window.clearTimeout(timer);
  }, [effectiveExpiresAt, confirmed]);
  const isHoldExpired = expired;

  const depositConfig: DepositConfig | null = useMemo(() => {
    if (!venueConfig || venueConfig.deposit.amountCents == null) return null;
    return {
      enabled: venueConfig.deposit.enabled,
      depositType: venueConfig.deposit.depositType ?? "flat",
      amountCents: venueConfig.deposit.amountCents,
      currency: venueConfig.currencyCode.toLowerCase(),
      freeCancellationHours: venueConfig.deposit.freeCancellationHours,
      lateCancellationFeePercent: venueConfig.deposit.lateCancellationFeePercent,
      noShowFeePercent: venueConfig.deposit.noShowFeePercent,
    };
  }, [venueConfig]);

  const effectivePaymentConfig = useMemo(() => {
    if (!activeHold || !venue || !venueConfig) return null;
    return effectiveDepositPolicy({
      depositConfig,
      venueSlug: venue.slug,
      stripePublishableKey,
      serverRequiresDeposit: true,
      tableUpgradeFeeCents: activeHold.upgradeFeeCents,
      partySize: activeHold.partySize,
      currency: venueConfig.currencyCode,
    });
  }, [depositConfig, activeHold, venue, venueConfig, stripePublishableKey]);

  const cancellationPolicySummary = useDepositCancellationTerms(
    effectivePaymentConfig,
    activeHold?.partySize ?? 1
  );

  const format = useVenueFormat({
    ianaTimezone: venue?.ianaTimezone ?? venueConfig?.ianaTimezone ?? "",
    currencyCode: effectivePaymentConfig?.currency ?? venueConfig?.currencyCode ?? "usd",
  });

  const handleIntentCreated = (
    createdHoldId: string,
    clientSecret: string,
    intentType: DepositIntentType
  ) => {
    setExistingIntent({ holdId: createdHoldId, clientSecret, intentType });
  };

  const handleHoldExtended = (expiresAt: string) => {
    setHoldExpiresAt(expiresAt);
  };

  const handleDepositSuccess = useCallback(
    async (paymentIntentId: string) => {
      if (!venue || !hold || confirmingRef.current === hold.id) return;
      confirmingRef.current = hold.id;
      setFinalizing(true);
      setFinalizeError(null);

      try {
        for (const delayMs of PAYMENT_CONFIRM_DELAYS_MS) {
          if (delayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
          }
          if (!mountedRef.current || confirmingRef.current !== hold.id) return;
          try {
            const { reservation, manageToken } = await api.holds.confirmForVenue(
              venue.slug,
              hold.id,
              guestDetails ? confirmBody(guestDetails, i18n.language) : {}
            );
            if (!mountedRef.current) return;
            clearStoredSession(hold.id);
            setConfirmed({ reservation, manageToken, paymentIntentId, hold });
            return;
          } catch (err) {
            if (!mountedRef.current) return;
            if (err instanceof ApiClientError && err.statusCode === 402) continue;
            if (err instanceof ApiClientError && err.statusCode === 410) {
              clearStoredSession(hold.id);
              setExpired(true);
              return;
            }
            setFinalizeError(describeApiError(err, t).detail);
            return;
          }
        }
        if (mountedRef.current) {
          setFinalizeError(t("bookingWidget.errors.paymentNotConfirmed"));
        }
      } finally {
        if (confirmingRef.current === hold.id) {
          confirmingRef.current = null;
        }
        if (mountedRef.current) {
          setFinalizing(false);
        }
      }
    },
    [api, venue, hold, guestDetails, i18n.language, t]
  );

  const handleCancel = useCallback(() => {
    if (venue && hold) {
      void api.holds.releaseForVenue(venue.slug, hold.id).catch(() => undefined);
      clearStoredSession(hold.id);
    }
    navigate(venueSlug ? `/book/${encodeURIComponent(venueSlug)}` : FALLBACK_HOME_URL);
  }, [api, venue, hold, navigate, venueSlug]);

  const requireEmail = venueConfig?.settings.requireEmail === true;
  const requirePhone = venueConfig?.settings.requirePhone === true;
  const contactRequired = requireEmail || requirePhone;

  const backHref = venueSlug ? `/book/${encodeURIComponent(venueSlug)}` : FALLBACK_HOME_URL;
  const renderRecovery = (heading: string, description: string) => (
    <main className={styles.page}>
      <div className={styles.errorCenter}>
        <EmptyState
          variant="elevated"
          headingLevel={1}
          heading={heading}
          description={description}
          action={
            venueSlug ? (
              <Link className={styles.notFoundLink} to={backHref}>
                {t("publicBooking.checkout.backToBooking")}
              </Link>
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

  if (!venueSlug || !holdId || (!sessionId && !confirmed)) {
    return renderRecovery(
      t("publicBooking.checkout.missingLinkHeading"),
      t("publicBooking.checkout.missingLinkDescription")
    );
  }

  if (!confirmed && (isVenueLoading || (isConfigLoading && !isConfigFetched) || isHoldLoading)) {
    return (
      <main className={styles.page}>
        <header className={styles.header}>
          <PageHeader title={t("publicBooking.loading")} />
        </header>
      </main>
    );
  }

  if (venueError || configError || !venue) {
    return renderRecovery(
      t("publicBooking.notFoundHeading"),
      t("publicBooking.notFoundDescription")
    );
  }

  if (!confirmed && (holdError || !hold || isHoldExpired)) {
    return renderRecovery(
      t("publicBooking.checkout.expiredHeading"),
      t("publicBooking.checkout.expiredDescription")
    );
  }

  return (
    <VenueThemeScope theme={venueConfig?.theme}>
      <main className={styles.page}>
        <header className={styles.header}>
          <PageHeader
            title={venue.name}
            description={
              <Text variant="body" color="secondary">
                {t("publicBooking.checkout.heading")}
              </Text>
            }
          />
        </header>

        <ContentReveal>
          <div className={styles.widgetWrapper}>
            {confirmed ? (
              <ConfirmationView
                reservation={confirmed.reservation}
                depositAmountCents={
                  effectivePaymentConfig && activeHold
                    ? quoteDeposit(effectivePaymentConfig, activeHold.partySize)
                    : null
                }
                depositCurrency={effectivePaymentConfig?.currency ?? null}
                cancellationPolicySummary={cancellationPolicySummary}
                venueConfig={venueConfig}
                venueTimezone={venue.ianaTimezone}
                manageToken={confirmed.manageToken}
                cancellationUrl={
                  confirmed.manageToken ? manageReservationUrl(confirmed.manageToken) : undefined
                }
                onNewBooking={() => navigate(backHref)}
              />
            ) : effectivePaymentConfig && hold && contactRequired && !detailsSubmitted ? (
              <GuestDetailsForm
                api={api}
                venueSlug={venue.slug}
                slot={{ time: hold.startTime, available: true }}
                hold={effectiveExpiresAt ? { ...hold, expiresAt: effectiveExpiresAt } : hold}
                date={hold.date}
                partySize={hold.partySize}
                venueTimezone={venue.ianaTimezone}
                isLoading={false}
                error={null}
                requireEmail={requireEmail}
                requirePhone={requirePhone}
                initialDetails={guestDetails}
                onSubmit={(details) => {
                  setGuestDetails(details);
                  setDetailsSubmitted(true);
                }}
                // Omit onBack: hosted checkout has no prior step, and wiring handleCancel to "Back"
                // would silently release the hold (including after a reload following card auth).
              />
            ) : effectivePaymentConfig && hold ? (
              <Stack gap="md">
                <Card>
                  <Stack gap="xs">
                    <Text variant="label" as="h2">
                      {t("publicBooking.checkout.summaryTitle")}
                    </Text>
                    <Text variant="body">
                      {format.formatLongDateWithYear(hold.date)} ·{" "}
                      {format.formatTime(hold.startTime)}
                    </Text>
                    <Text variant="caption" color="secondary">
                      {t("bookingWidget.guests", { count: hold.partySize })}
                    </Text>
                  </Stack>
                </Card>

                <PaymentStep
                  api={api}
                  depositConfig={effectivePaymentConfig}
                  partySize={hold.partySize}
                  holdId={hold.id}
                  guest={guestDetails ?? { name: "", email: "", phone: "" }}
                  venueSlug={venue.slug}
                  stripePublishableKey={stripePublishableKey}
                  onSuccess={handleDepositSuccess}
                  onHoldExtended={handleHoldExtended}
                  existingClientSecret={
                    existingIntent?.holdId === hold.id ? existingIntent.clientSecret : null
                  }
                  existingIntentType={
                    existingIntent?.holdId === hold.id ? existingIntent.intentType : null
                  }
                  onIntentCreated={handleIntentCreated}
                  onBack={contactRequired ? () => setDetailsSubmitted(false) : undefined}
                  onCancel={handleCancel}
                  finalizing={finalizing}
                  finalizeError={finalizeError}
                />
              </Stack>
            ) : (
              <EmptyState
                variant="elevated"
                heading={t("publicBooking.checkout.unavailableHeading")}
                description={
                  venue.phone
                    ? t("publicBooking.checkout.unavailableCall", { phone: venue.phone })
                    : t("publicBooking.checkout.unavailableDescription")
                }
                action={
                  <Link className={styles.notFoundLink} to={backHref}>
                    {t("publicBooking.checkout.backToBooking")}
                  </Link>
                }
              />
            )}
          </div>
        </ContentReveal>

        <footer className={styles.footer}>
          <Text variant="caption" color="tertiary" align="center">
            {t("publicBooking.poweredBy")}
          </Text>
        </footer>
      </main>
    </VenueThemeScope>
  );
}
