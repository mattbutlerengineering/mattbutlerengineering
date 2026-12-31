import { useState, useMemo, useCallback, useEffect } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  Alert,
  Badge,
  Button,
  Card,
  Divider,
  SegmentedControl,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
} from "@mattbutlerengineering/rialto";
import { PageBody } from "../components/PageBody";
import { PageHeader } from "../components/PageHeader";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner";
import { describeApiError } from "../lib/describe-api-error.js";
import { appUrl } from "../lib/host-brand.js";
import { availabilityPath } from "../components/availability/availability-address.js";
import {
  BookingWidget,
  WidgetLocaleScope,
  VenueThemeScope,
  hasOperatingHours,
} from "../components/booking-widget";
import { useVenue } from "../contexts/VenueContext.js";
import { downloadQrSvg, generateQrSvg, qrSvgToDataUrl } from "../utils/qr-svg.js";
import { highlightEmbedCode } from "./highlight-embed-code.js";
import styles from "./BookingWidgetDemoPage.module.css";

/* ── Constants ─────────────────────────────── */

const deviceSegments = (t: TFunction) => [
  { id: "desktop", label: t("widgetDemo.device.desktop") },
  { id: "tablet", label: t("widgetDemo.device.tablet") },
  { id: "mobile", label: t("widgetDemo.device.mobile") },
];

const DEVICE_WIDTHS: Record<string, string> = {
  desktop: "100%",
  tablet: "768px",
  mobile: "375px",
};

const deviceLabel = (t: TFunction, frame: string): string =>
  frame === "desktop" ? t("widgetDemo.device.fullWidth") : (DEVICE_WIDTHS[frame] ?? "");

type CopyStatus = "idle" | "copied" | "failed";

interface ScopedCopyState {
  readonly url: string | null;
  readonly status: CopyStatus;
}

const HTML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  "&": "&amp;",
  '"': "&quot;",
  "'": "&#39;",
  "<": "&lt;",
  ">": "&gt;",
};

/** Escapes HTML special characters before interpolating into attribute values or element text. */
function escapeHtml(value: string): string {
  return value.replace(/[&"'<>]/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/* ── Loading skeleton ──────────────────────── */

function BookingWidgetDemoSkeleton() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t("widgetDemo.title")} description={t("widgetDemo.loading")} />
      <PageBody>
        <SkeletonGroup>
          <Skeleton variant="card" width="100%" height={180} />
          <Skeleton variant="card" width="100%" height={400} />
          <Skeleton variant="card" width="100%" height={180} />
        </SkeletonGroup>
      </PageBody>
    </>
  );
}

/* ── Main component ────────────────────────── */

export function BookingWidgetDemoPage() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  // The venue is the one picked in the side navigation, like every other page.
  const { selectedVenue, selectedVenueId, isLoading, venuesError, refetchVenues } = useVenue();
  const loadFailure = venuesError ? describeApiError(venuesError) : null;
  const [deviceFrame, setDeviceFrame] = useState("desktop");
  const [linkCopyState, setLinkCopyState] = useState<ScopedCopyState | null>(null);
  const [embedCopyState, setEmbedCopyState] = useState<ScopedCopyState | null>(null);
  const [qrState, setQrState] = useState<{
    url: string;
    svg: string | null;
    failed: boolean;
  } | null>(null);

  const handleSetHours = useCallback(() => navigate(availabilityPath({ view: "hub" })), [navigate]);

  const venueSlug = selectedVenue?.slug;
  const venueName = selectedVenue?.name;

  const publicUrl = useMemo(() => {
    if (!venueSlug) return null;
    return appUrl(`/v/${encodeURIComponent(venueSlug)}`);
  }, [venueSlug]);

  const embedCode = useMemo(() => {
    const href = escapeHtml(publicUrl ?? appUrl("/v/your-venue"));
    const label = escapeHtml(
      venueName
        ? t("widgetDemo.embed.buttonText", { venue: venueName })
        : t("widgetDemo.embed.buttonTextFallback")
    );
    return `<a
  href="${href}"
  target="_blank"
  rel="noopener noreferrer"
  style="display: inline-block; padding: 12px 24px; background: #18181b; color: #ffffff; text-decoration: none; border-radius: 8px; font-family: system-ui, sans-serif; font-weight: 600;"
>${label}</a>`;
  }, [publicUrl, venueName, t]);

  useEffect(() => {
    if (!publicUrl) return;
    let cancelled = false;
    void generateQrSvg(publicUrl)
      .then((svg) => {
        if (!cancelled) setQrState({ url: publicUrl, svg, failed: false });
      })
      .catch(() => {
        if (!cancelled) setQrState({ url: publicUrl, svg: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [publicUrl]);

  const qrSvg = publicUrl && qrState?.url === publicUrl ? qrState.svg : null;
  const qrFailed = publicUrl && qrState?.url === publicUrl ? qrState.failed : false;
  const linkCopyStatus: CopyStatus =
    linkCopyState?.url === publicUrl ? linkCopyState.status : "idle";
  const embedCopyStatus: CopyStatus =
    embedCopyState?.url === publicUrl ? embedCopyState.status : "idle";

  const copyText = useCallback(
    async (text: string, setStatus: (next: ScopedCopyState) => void) => {
      try {
        await navigator.clipboard.writeText(text);
        setStatus({ url: publicUrl, status: "copied" });
      } catch {
        setStatus({ url: publicUrl, status: "failed" });
      }
    },
    [publicUrl]
  );

  const handleDownloadQr = useCallback(() => {
    if (!qrSvg || !venueSlug) return;
    downloadQrSvg(qrSvg, `${venueSlug}-booking-qr.svg`);
  }, [qrSvg, venueSlug]);

  if (isLoading) {
    return <BookingWidgetDemoSkeleton />;
  }

  return (
    <>
      <PageHeader title={t("widgetDemo.title")} description={t("widgetDemo.description")} />
      <PageBody>
        {loadFailure && (
          <ErrorRetryBanner
            title={t("widgetDemo.loadError")}
            error={loadFailure.detail}
            details={loadFailure.raw}
            onRetry={refetchVenues}
          />
        )}

        {/* Direct Booking & Share Kit */}
        {selectedVenue && publicUrl ? (
          <section>
            <Stack gap="md">
              <div className={styles.sectionHeading}>
                <Text variant="label" color="primary">
                  {t("widgetDemo.share.title")}
                </Text>
                <Badge variant="success" size="sm">
                  {t("widgetDemo.share.liveBadge")}
                </Badge>
              </div>

              <Card
                variant="flat"
                className={styles.shareCard}
                data-testid="direct-booking-share-kit"
              >
                <div className={styles.shareGrid}>
                  <Stack gap="md" className={styles.shareDetails}>
                    <Stack gap="xs">
                      <Text variant="label" color="primary">
                        {t("widgetDemo.share.linkHeading")}
                      </Text>
                      <Text variant="caption" color="secondary">
                        {t("widgetDemo.share.linkDescription")}
                      </Text>
                    </Stack>

                    <div className={styles.urlBox}>
                      <code className={styles.urlCode}>{publicUrl}</code>
                    </div>

                    <div className={styles.shareActions}>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void copyText(publicUrl, setLinkCopyState)}
                      >
                        {t("widgetDemo.share.copyLink")}
                      </Button>
                      <a
                        className={styles.openLink}
                        href={publicUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {t("widgetDemo.share.openPage")}
                      </a>
                    </div>

                    <div role="status" aria-live="polite">
                      {linkCopyStatus === "copied" && (
                        <Text variant="caption" color="success">
                          {t("widgetDemo.share.linkCopied")}
                        </Text>
                      )}
                      {linkCopyStatus === "failed" && (
                        <Text variant="caption" color="error">
                          {t("widgetDemo.share.copyFailed")}
                        </Text>
                      )}
                    </div>
                  </Stack>

                  <div className={styles.qrPanel} data-testid="booking-qr-section">
                    <div className={styles.qrFrame}>
                      {qrSvg ? (
                        <img
                          className={styles.qrImage}
                          src={qrSvgToDataUrl(qrSvg)}
                          alt={t("widgetDemo.share.qrAlt", { venue: selectedVenue.name })}
                        />
                      ) : qrFailed ? (
                        <Text variant="caption" color="error">
                          {t("widgetDemo.share.qrFailed")}
                        </Text>
                      ) : (
                        <SkeletonGroup>
                          <Skeleton variant="rect" width={160} height={160} />
                        </SkeletonGroup>
                      )}
                    </div>
                    <Text variant="caption" color="secondary" align="center">
                      {t("widgetDemo.share.qrHint")}
                    </Text>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={handleDownloadQr}
                      disabled={!qrSvg}
                    >
                      {t("widgetDemo.share.downloadQr")}
                    </Button>
                  </div>
                </div>
              </Card>
            </Stack>
          </section>
        ) : null}

        {/* Branded live preview */}
        <section>
          <Stack gap="md">
            <div className={styles.previewHeader}>
              <div className={styles.sectionHeading}>
                <Text variant="label" color="primary">
                  {t("widgetDemo.preview.title")}
                </Text>
                <Badge variant="accent" size="sm">
                  {t("widgetDemo.preview.badge")}
                </Badge>
              </div>
              <SegmentedControl
                segments={deviceSegments(t)}
                value={deviceFrame}
                onChange={setDeviceFrame}
                size="sm"
              />
            </div>

            {/* The embedded widget is what a guest sees, so dashboard identity is cleared and Brand Match takes over. */}
            <Card variant="flat" className={styles.previewCard} data-identity="none">
              <div className={styles.deviceFrameWrapper}>
                <div
                  className={styles.deviceFrame}
                  style={{ maxInlineSize: DEVICE_WIDTHS[deviceFrame] }}
                >
                  {selectedVenueId ? (
                    <WidgetLocaleScope followDashboardOnce>
                      <VenueThemeScope theme={selectedVenue?.settings?.theme}>
                        <BookingWidget
                          venueId={selectedVenueId}
                          // The preview holds real slots through the public,
                          // slug-scoped route (#4487) — without the slug it could
                          // browse but never hold.
                          venueSlug={selectedVenue?.slug}
                          audience="staff"
                          hasOperatingHours={hasOperatingHours(selectedVenue?.operatingHours)}
                          venueTimezone={selectedVenue?.ianaTimezone}
                          onSetHours={handleSetHours}
                        />
                      </VenueThemeScope>
                    </WidgetLocaleScope>
                  ) : (
                    <Alert variant="info" title={t("alertTitle.noVenues")}>
                      {t("widgetDemo.noVenues")}
                    </Alert>
                  )}
                </div>
                <Text variant="caption" color="tertiary" className={styles.frameSizeLabel}>
                  {deviceLabel(t, deviceFrame)}
                </Text>
              </div>
            </Card>
            <Text variant="caption" color="secondary">
              {t("widgetDemo.preview.note")}
            </Text>
          </Stack>
        </section>

        <Divider />

        {/* Website button snippet */}
        <section>
          <Stack gap="md">
            <div className={styles.sectionHeading}>
              <Text variant="label" color="primary">
                {t("widgetDemo.embed.title")}
              </Text>
            </div>

            <Card variant="flat" className={styles.codeCard} data-testid="embed-snippet-section">
              <Stack gap="sm">
                <div className={styles.codeHeader}>
                  <Text variant="caption" color="tertiary">
                    {t("widgetDemo.embed.buttonLabel")}
                  </Text>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void copyText(embedCode, setEmbedCopyState)}
                  >
                    {t("widgetDemo.embed.copy")}
                  </Button>
                </div>
                <div className={styles.codeBlock}>
                  <pre className={styles.codeBlockPre} data-testid="embed-code">
                    <code>{highlightEmbedCode(embedCode)}</code>
                  </pre>
                </div>
              </Stack>
            </Card>

            <div role="status" aria-live="polite">
              {embedCopyStatus === "copied" && (
                <Text variant="caption" color="success">
                  {t("widgetDemo.embed.copied")}
                </Text>
              )}
              {embedCopyStatus === "failed" && (
                <Text variant="caption" color="error">
                  {t("widgetDemo.share.copyFailed")}
                </Text>
              )}
            </div>

            <Text variant="caption" color="secondary">
              {t("widgetDemo.embed.note")}
            </Text>
          </Stack>
        </section>
      </PageBody>
    </>
  );
}
