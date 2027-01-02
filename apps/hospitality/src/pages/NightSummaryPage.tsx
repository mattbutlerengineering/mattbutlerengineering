import { useEffect } from "react";
import { Link, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { ChannelAttributionSummary, EndOfServiceSummary } from "@mbe/types";
import {
  Divider,
  EmptyState,
  Heading,
  IconButton,
  Input,
  PaperReceipt,
  Skeleton,
  SkeletonGroup,
  Stat,
  Text,
} from "@mattbutlerengineering/rialto";
import { useVenue } from "../contexts/VenueContext.js";
import { useLastServiceDate } from "../hooks/useLastServiceDate.js";
import { useEndOfService } from "../hooks/useEndOfService.js";
import { isWaiting } from "../components/recovery/evidence-words.js";
import { useRecoveryCases } from "../hooks/useRecoveryCases.js";
import { useStatusMessage } from "../hooks/useStatusMessage.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { addDays, deviceDate } from "../utils/service-day.js";
import { formatCount, formatRating } from "../utils/format.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { LiveStatus } from "../components/LiveStatus.js";
import { ChevronLeftIcon, ChevronRightIcon } from "./timeline-icons.js";
import { PageBody } from "../components/PageBody.js";
import { PageHeader } from "../components/PageHeader.js";
import { TimeUpgradePilotReport } from "../components/dashboard/TimeUpgradePilotReport.js";
import styles from "./NightSummaryPage.module.css";

function NightLoadingSkeleton() {
  const { t } = useTranslation();
  return (
    <div role="status" aria-busy="true">
      <Text as="span" className={styles.srOnly}>
        {t("night.loading")}
      </Text>
      <SkeletonGroup>
        <div className={styles.figures}>
          <Skeleton variant="card" width="100%" height={120} className={styles.lead} />
          <Skeleton variant="card" width="100%" height={120} />
          <Skeleton variant="card" width="100%" height={120} />
        </div>
      </SkeletonGroup>
    </div>
  );
}

/** Covers get the lead tile; turns and no-shows follow. Turned away joins once it is reported. */
function NightFigures({ summary, locale }: { summary: EndOfServiceSummary; locale: string }) {
  const { t } = useTranslation();
  return (
    <div className={styles.figures}>
      <Stat
        className={styles.lead}
        size="lg"
        label={t("night.covers")}
        value={formatCount(summary.covers, locale)}
      />
      <Stat
        size="md"
        label={t("night.tableTurns")}
        value={formatCount(summary.tableTurns, locale)}
      />
      <Stat size="md" label={t("night.noShows")} value={formatCount(summary.noShows, locale)} />
      {summary.turnedAway !== null && (
        <Stat
          size="md"
          label={t("night.turnedAway")}
          value={formatCount(summary.turnedAway, locale)}
        />
      )}
    </div>
  );
}

/**
 * Guest satisfaction for the night: the summary's average of every rating left on that
 * service date, and how many recovery cases still wait on the desk. Counts only,
 * so no guest detail reaches this page. Silent until the cases load (a failure here must not
 * read as "0 open").
 */
function NightSatisfaction({
  venueId,
  average,
  locale,
}: {
  venueId: string;
  average: number | null;
  locale: string;
}) {
  const { t } = useTranslation();
  const { data, error, refetch } = useRecoveryCases({ venueId });
  const failure = error ? describeApiError(error, t) : null;
  const waiting = data?.filter(isWaiting).length ?? 0;

  return (
    <>
      <div className={styles.figures}>
        <Stat
          size="md"
          label={t("night.satisfaction.averageRating")}
          value={average === null ? "—" : formatRating(average, locale)}
        />
        {data && (
          <Stat
            size="md"
            label={t("night.satisfaction.openCases")}
            value={formatCount(waiting, locale)}
          />
        )}
      </div>
      {waiting > 0 && (
        <Link className={styles.link} to="/guests?tab=recovery">
          {t("night.satisfaction.openDesk")}
        </Link>
      )}
      {failure && (
        <ErrorRetryBanner
          title={t("recovery.loadError")}
          error={failure.detail}
          details={failure.raw}
          onRetry={() => void refetch()}
        />
      )}
    </>
  );
}

/** Direct-channel covers, deposit revenue, and per-source attribution breakdown (#12879). */
function NightAttribution({
  attribution,
  locale,
  formatMoney,
}: {
  attribution: ChannelAttributionSummary;
  locale: string;
  formatMoney: (cents: number) => string;
}) {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="night-attribution-heading" className={styles.attribution}>
      <Divider spacing="compact" />
      <Heading level={3} size={6} id="night-attribution-heading">
        {t("night.attribution.title")}
      </Heading>
      <div className={styles.figures}>
        <Stat
          size="md"
          label={t("night.attribution.directCovers")}
          value={formatCount(attribution.directCovers, locale)}
        />
        <Stat
          size="md"
          label={t("night.attribution.directDepositRevenue")}
          value={formatMoney(attribution.directDepositCents)}
        />
      </div>
      {attribution.bySource.length > 0 && (
        <ul className={styles.channelList} aria-label={t("night.attribution.channelListLabel")}>
          {attribution.bySource.map((entry) => (
            <li key={entry.source} className={styles.channelRow}>
              <Text variant="body" color="primary">
                {t(`night.channels.${entry.source}`)}
              </Text>
              <div className={styles.channelMeta}>
                <Text variant="caption" color="secondary">
                  {t("night.attribution.coversCount", { count: entry.covers })}
                </Text>
                {entry.depositCents > 0 && (
                  <Text variant="caption" color="primary">
                    {formatMoney(entry.depositCents)}
                  </Text>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The night in numbers: the closing summary a host reads before the chairs go up.
 * Counts only. "Turned away" appears once the Lost Demand Ledger reports it
 * (`turnedAway` is null until then), so no tile ever sits empty.
 */
export function NightSummaryPage() {
  const { selectedVenueId } = useVenue();
  const { t } = useTranslation();
  const fmt = useVenueFormat();
  const [searchParams, setSearchParams] = useSearchParams();
  const last = useLastServiceDate(selectedVenueId);
  const { status, announce } = useStatusMessage();

  // No ?date: the service day that last opened. Until the venue's hours load there is no honest
  // answer, so nothing is fetched; the calendar date is used only once reading the hours failed.
  const hoursFailed = last.date === null && last.status === "error";
  const fallbackDate = hoursFailed ? deviceDate(new Date()) : null;
  const latestDate = last.date ?? fallbackDate;
  const selectedDate = searchParams.get("date") ?? latestDate;

  const {
    data: summary,
    isLoading,
    error: queryError,
    refetch,
  } = useEndOfService({
    date: selectedDate ?? "",
    venueId: selectedVenueId ?? "",
    enabled: Boolean(selectedVenueId && selectedDate),
  });

  const errorDescription = queryError ? describeApiError(queryError) : null;
  const dateLabel = selectedDate ? fmt.formatServiceDate(selectedDate) : "";
  const loaded = selectedDate !== null && !isLoading && summary != null;
  const loadedDate = loaded ? summary.date : null;

  // Every date change (and a successful retry) is spoken once its figures land.
  useEffect(() => {
    if (loadedDate) announce(t("night.loaded", { date: fmt.formatServiceDate(loadedDate) }));
  }, [loadedDate, announce, fmt, t]);

  const goTo = (date: string) =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("date", date);
      return next;
    });
  const quiet = loaded && summary.covers === 0 && summary.tableTurns === 0 && summary.noShows === 0;

  return (
    <>
      <PageHeader title={t("night.title")} description={t("night.description")} />
      <LiveStatus status={status} />

      <PageBody>
        <div className={styles.toolbar}>
          <IconButton
            icon={<ChevronLeftIcon />}
            aria-label={t("night.previous")}
            variant="secondary"
            className={styles.step}
            disabled={!selectedDate}
            onClick={() => selectedDate && goTo(addDays(selectedDate, -1))}
          />
          <Input
            aria-label={t("night.serviceDate")}
            type="date"
            value={selectedDate ?? ""}
            onChange={(e) => e.target.value && goTo(e.target.value)}
          />
          <IconButton
            icon={<ChevronRightIcon />}
            aria-label={t("night.next")}
            variant="secondary"
            className={styles.step}
            disabled={!selectedDate || !latestDate || selectedDate >= latestDate}
            onClick={() => selectedDate && goTo(addDays(selectedDate, 1))}
          />
        </div>

        {hoursFailed && !searchParams.get("date") && (
          <Text variant="caption" color="secondary" className={styles.note}>
            {t("night.hoursUnknown")}
          </Text>
        )}

        {errorDescription && (
          <ErrorRetryBanner
            title={t("night.loadError")}
            error={errorDescription.detail}
            details={errorDescription.raw}
            onRetry={() => void refetch()}
          />
        )}

        {(isLoading || selectedDate === null) && <NightLoadingSkeleton />}

        {loaded && quiet && (
          <EmptyState
            illustration="night-summary"
            variant="flat"
            heading={t("night.empty.heading", { date: dateLabel })}
            description={t("night.empty.description")}
          />
        )}

        {loaded && !quiet && (
          <PaperReceipt>
            <div className={styles.results}>
              <Heading level={2} size={5}>
                {dateLabel}
              </Heading>
              <NightFigures summary={summary} locale={fmt.locale} />
              {selectedVenueId && (
                <NightSatisfaction
                  venueId={selectedVenueId}
                  average={summary.averageRating ?? null}
                  locale={fmt.locale}
                />
              )}
              {summary.attribution && summary.attribution.bySource.length > 0 && (
                <NightAttribution
                  attribution={summary.attribution}
                  locale={fmt.locale}
                  formatMoney={fmt.formatMoney}
                />
              )}
            </div>
          </PaperReceipt>
        )}

        <TimeUpgradePilotReport
          venueId={selectedVenueId ?? null}
          date={selectedDate}
          locale={fmt.locale}
        />
      </PageBody>
    </>
  );
}
