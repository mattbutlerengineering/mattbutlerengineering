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
import {
  effectiveDepositPolicy,
  withChargedAmount,
} from "../components/booking-widget/effectiveDepositPolicy.js";
import { arrivalDate } from "../utils/service-day.js";
import { useDepositCancellationTerms } from "../components/booking-widget/formatDepositCancellationTerms.js";
import { PageHeader } from "../components/PageHeader.js";
import { VenueLocation } from "../components/manage-reservation/VenueLocation.js";
import { mayLoadLater } from "../components/error-page/load-failure.js";
import { TryAgainPage } from "../components/error-page/TryAgainPage.js";
import { useDocumentTitle } from "../hooks/useDocumentTitle.js";
import { usePublicApiClient } from "../hooks/usePublicApiClient.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { describeGuestApiError } from "../lib/describe-api-error.js";
import { homeUrl, manageReservationUrl } from "../lib/host-brand.js";
import {
  clearStoredCheckout,
  markCheckoutConfirmed,
  readCheckoutAmount,
  storeCheckoutAmount,
  wasCheckoutConfirmed,
  readCheckoutFragment,
  readStoredCheckout,
  storeCheckout,
} from "../lib/checkout-link.js";
import styles from "./PublicBookingPage.module.css";

const BASE_URL = import.meta.env.VITE_API_URL ?? "";
const FALLBACK_HOME_URL = homeUrl();
const PAYMENT_CONFIRM_DELAYS_MS = [0, 500, 1000, 2000, 3000] as const;

/**
 * Hosted deposit-checkout route (`/book/:venueSlug/checkout?holdId=...#session=...`) for resuming
 * a held booking (#13694). The hold session capability token, and an agent link's signed guest token
 * (#13902), ride in the URL fragment, are copied into sessionStorage, and are immediately stripped
 * from the URL via `history.replaceState`.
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
    amountCents: number;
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
    /** Absent when the booking was finished after a reload. */
    paymentIntentId?: string;
    /** Set after a reload: what was authorised before it, or null when that is not known. */
    resumedAmountCents?: number | null;
    hold: ReservationHold;
  } | null>(null);
  const confirmingRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const fromHash = holdId ? readCheckoutFragment(location.hash) : null;
  const sessionFromHash = fromHash?.sessionId ?? null;
  const tokenFromHash = fromHash?.guestToken ?? null;
  // A link's own fragment wins whole: a link with no guest token is an ordinary booking.
  const { sessionId, guestToken } = !holdId
    ? { sessionId: null, guestToken: null }
    : sessionFromHash
      ? { sessionId: sessionFromHash, guestToken: tokenFromHash }
      : readStoredCheckout(holdId);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Copy the fragment to sessionStorage and strip it so the capability tokens never
  // linger in browser history or outbound referrers.
  useEffect(() => {
    if (!holdId || !sessionFromHash) return;
    storeCheckout(holdId, sessionFromHash, tokenFromHash);
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${window.location.search}`
    );
  }, [holdId, sessionFromHash, tokenFromHash]);

  const publicApiClient = usePublicApiClient({ baseUrl: BASE_URL, maxRetries: 0 });
  const api = useMemo(() => {
    if (sessionId) {
      publicApiClient.holds.setSessionId(sessionId);
    }
    publicApiClient.holds.setGuestToken(guestToken);
    return publicApiClient;
  }, [publicApiClient, sessionId, guestToken]);

  const {
    data: venue,
    isPending: isVenuePending,
    error: venueError,
    refetch: refetchVenue,
  } = useQuery({
    queryKey: ["publicVenueBySlug", venueSlug],
    queryFn: () => api.venues.getBySlug(venueSlug as string),
    enabled: Boolean(venueSlug),
    retry: false,
  });

  const {
    data: venueConfig,
    isPending: isConfigPending,
    error: configError,
    refetch: refetchConfig,
  } = useQuery({
    queryKey: ["publicVenueConfig", venueSlug],
    queryFn: () => api.venues.getPublicConfig(venueSlug as string),
    enabled: Boolean(venueSlug),
    retry: false,
  });

  const {
    data: hold,
    isPending: isHoldPending,
    error: holdError,
    refetch: refetchHold,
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

  // After a reload the server does not say the amount again while the deposit stands.
  const resumedCents = confirmed
    ? confirmed.resumedAmountCents
    : hold && (readCheckoutAmount(hold.id) ?? undefined);
  const chargedCents =
    existingIntent && existingIntent.holdId === activeHold?.id
      ? existingIntent.amountCents
      : (resumedCents ?? null);
  const effectivePaymentConfig = useMemo(() => {
    if (!activeHold || !venue || !venueConfig) return null;
    // The local quote can differ from what was authorised, so an unknown amount is not shown (#15467).
    if (resumedCents === null) return null;
    const quoted = effectiveDepositPolicy({
      depositConfig,
      venueSlug: venue.slug,
      stripePublishableKey,
      serverRequiresDeposit: true,
      tableUpgradeFeeCents: activeHold.upgradeFeeCents,
      partySize: activeHold.partySize,
      currency: venueConfig.currencyCode,
    });
    return withChargedAmount(quoted, activeHold.partySize, chargedCents);
  }, [
    depositConfig,
    activeHold,
    venue,
    venueConfig,
    stripePublishableKey,
    chargedCents,
    resumedCents,
  ]);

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
    intentType: DepositIntentType,
    amountCents: number
  ) => {
    setExistingIntent({ holdId: createdHoldId, clientSecret, intentType, amountCents });
    storeCheckoutAmount(createdHoldId, amountCents);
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
            clearStoredCheckout(hold.id);
            markCheckoutConfirmed(hold.id);
            setConfirmed({ reservation, manageToken, paymentIntentId, hold });
            return;
          } catch (err) {
            if (!mountedRef.current) return;
            if (err instanceof ApiClientError && err.statusCode === 402) continue;
            if (err instanceof ApiClientError && err.statusCode === 410) {
              clearStoredCheckout(hold.id);
              setExpired(true);
              return;
            }
            setFinalizeError(describeGuestApiError(err, t).detail);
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

  // The deposit request found a deposit, so the card may have been authorised before a reload.
  // Confirm refuses with a 402 unless it was, and the payment step's message then stands (#15455).
  // Any other refusal is handed back for the payment step to show (#15460).
  const handleDepositExists = useCallback(async (): Promise<unknown> => {
    if (!venue || !hold || confirmingRef.current === hold.id) return undefined;
    confirmingRef.current = hold.id;
    setFinalizing(true);
    const body = guestDetails ? confirmBody(guestDetails, i18n.language) : {};
    try {
      const { reservation, manageToken } = await api.holds.confirmForVenue(
        venue.slug,
        hold.id,
        body
      );
      if (!mountedRef.current) return undefined;
      const resumedAmountCents = readCheckoutAmount(hold.id);
      clearStoredCheckout(hold.id);
      markCheckoutConfirmed(hold.id);
      setConfirmed({ reservation, manageToken, hold, resumedAmountCents });
      return undefined;
    } catch (err) {
      if (!mountedRef.current) return undefined;
      if (err instanceof ApiClientError && err.statusCode === 402) return undefined;
      if (err instanceof ApiClientError && err.statusCode === 410) {
        clearStoredCheckout(hold.id);
        setExpired(true);
        return undefined;
      }
      return err;
    } finally {
      confirmingRef.current = null;
      if (mountedRef.current) setFinalizing(false);
    }
  }, [api, venue, hold, guestDetails, i18n.language, setConfirmed, setExpired, setFinalizing]);

  const handleCancel = useCallback(() => {
    if (venue && hold) {
      void api.holds.releaseForVenue(venue.slug, hold.id).catch(() => undefined);
      clearStoredCheckout(hold.id);
    }
    navigate(venueSlug ? `/book/${encodeURIComponent(venueSlug)}` : FALLBACK_HOME_URL);
  }, [api, venue, hold, navigate, venueSlug]);

  const requireEmail = venueConfig?.settings.requireEmail === true;
  const requirePhone = venueConfig?.settings.requirePhone === true;
  // With a guest token the server says which required details the guest's record lacks (#13902).
  // If it lacks one, the ordinary form asks for all of them: the server then books what was typed.
  const onRecord = hold?.guestContactMissing;
  const contactRequired = onRecord
    ? onRecord.email || onRecord.phone
    : requireEmail || requirePhone;

  const backHref = venueSlug ? `/book/${encodeURIComponent(venueSlug)}` : FALLBACK_HOME_URL;
  const renderRecovery = (heading: string, description: string) => (
    <main className={styles.page}>
      <div className={styles.errorCenter}>
        <EmptyState
          illustration="booking"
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

  if (venueSlug && holdId && !sessionId && !confirmed && wasCheckoutConfirmed(holdId)) {
    return renderRecovery(
      t("publicBooking.checkout.alreadyConfirmedHeading"),
      t("publicBooking.checkout.alreadyConfirmedDescription")
    );
  }

  if (!venueSlug || !holdId || (!sessionId && !confirmed)) {
    return renderRecovery(
      t("publicBooking.checkout.missingLinkHeading"),
      t("publicBooking.checkout.missingLinkDescription")
    );
  }

  // Pending: no answer yet, also while a failed load is retried or waits for the connection.
  if (isVenuePending || isConfigPending || (!confirmed && isHoldPending)) {
    return (
      <main className={styles.page}>
        <header className={styles.header}>
          <PageHeader title={t("publicBooking.loading")} />
        </header>
      </main>
    );
  }

  // Only what is still missing counts: a failed refresh leaves the payment form alone.
  const failed = [
    ...(venue ? [] : [{ error: venueError, retry: refetchVenue }]),
    ...(venueConfig ? [] : [{ error: configError, retry: refetchConfig }]),
    ...(hold || confirmed ? [] : [{ error: holdError, retry: refetchHold }]),
  ].filter(({ error }) => mayLoadLater(error));
  if (failed[0]) {
    return (
      <main className={styles.page}>
        <TryAgainPage
          error={failed[0].error}
          onRetry={() => failed.forEach(({ retry }) => void retry())}
        />
      </main>
    );
  }

  if (!venue || !venueConfig) {
    return renderRecovery(
      t("publicBooking.notFoundHeading"),
      t("publicBooking.notFoundDescription")
    );
  }

  if (
    !confirmed &&
    holdError instanceof ApiClientError &&
    holdError.problemDetails.code === "GUEST_LINK_INVALID"
  ) {
    return renderRecovery(
      t("publicBooking.checkout.invalidLinkHeading"),
      t("publicBooking.checkout.invalidLinkDescription")
    );
  }

  if (!confirmed && (!hold || isHoldExpired || (holdError && !mayLoadLater(holdError)))) {
    return renderRecovery(
      t("publicBooking.checkout.expiredHeading"),
      t("publicBooking.checkout.expiredDescription")
    );
  }

  return (
    <VenueThemeScope theme={venueConfig.theme}>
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
          {venueConfig.profile?.address && (
            <VenueLocation venueName={venue.name} address={venueConfig.profile.address} />
          )}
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
                upgradeFeeCents={effectivePaymentConfig?.upgradeFeeCents ?? null}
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
                      {format.formatLongDateWithYear(
                        arrivalDate(hold.date, hold.startTime, venue.ianaTimezone)
                      )}{" "}
                      · {format.formatTime(hold.startTime)}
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
                  guestToken={guestToken ?? undefined}
                  stripePublishableKey={stripePublishableKey}
                  onSuccess={handleDepositSuccess}
                  onDepositExists={handleDepositExists}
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
                illustration="booking"
                variant="elevated"
                heading={t("publicBooking.checkout.unavailableHeading")}
                description={
                  venue.phone
                    ? t("publicBooking.checkout.unavailableCall", { phone: venue.phone })
                    : t("publicBooking.checkout.unavailableDescription")
                }
                action={
                  <Stack gap="sm" align="center">
                    {venue.phone && (
                      <a className={styles.notFoundLink} href={`tel:${venue.phone}`}>
                        {venue.phone}
                      </a>
                    )}
                    <Link
                      className={venue.phone ? styles.backLink : styles.notFoundLink}
                      to={backHref}
                    >
                      {t("publicBooking.checkout.backToBooking")}
                    </Link>
                  </Stack>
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
