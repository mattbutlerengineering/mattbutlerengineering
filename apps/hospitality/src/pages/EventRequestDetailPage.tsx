import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  Heading,
  Input,
  Skeleton,
  SkeletonGroup,
  Stack,
  Text,
} from "@mattbutlerengineering/rialto";
import type {
  EventProposalSent,
  EventProposalStatus,
  EventProposalSummary,
  EventRequestSummary,
} from "@mbe/types/schemas";
import { useRecordCrumb } from "../components/availability/record-crumb.js";
import { ProposalBuilder } from "../components/events/ProposalBuilder.js";
import { ErrorRetryBanner } from "../components/ErrorRetryBanner.js";
import { PageBody } from "../components/PageBody.js";
import { PageHeader } from "../components/PageHeader.js";
import { useVenue } from "../contexts/VenueContext.js";
import {
  useDeclineEventRequest,
  useEventProposals,
  useEventRequest,
  useReissueProposalLink,
} from "../hooks/useEventRequests.js";
import { useFocusAfter } from "../hooks/useFocusAfter.js";
import { useVenueFormat } from "../hooks/useVenueFormat.js";
import { blocksPage, isNotFound } from "../lib/blocks-page.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { EventStatusBadge } from "./EventsPage.js";
import styles from "./EventRequestDetailPage.module.css";

function isTerminalStatus(status: EventRequestSummary["status"]): boolean {
  return status === "ACCEPTED" || status === "DECLINED" || status === "EXPIRED";
}

function proposalBadgeVariant(status: EventProposalStatus): "accent" | "neutral" {
  return status === "SENT" || status === "ACCEPTED" ? "accent" : "neutral";
}

function formatTimeRange(
  startTime: string | null | undefined,
  endTime: string | null | undefined,
  formatLocalTime: (hhmm: string) => string
): string | null {
  if (!startTime) return null;
  if (!endTime) return formatLocalTime(startTime);
  return `${formatLocalTime(startTime)} – ${formatLocalTime(endTime)}`;
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.field}>
      <Text as="dt" variant="caption" color="secondary">
        {label}
      </Text>
      <Text as="dd" variant="body">
        {value}
      </Text>
    </div>
  );
}

function Fields({ request }: { request: EventRequestSummary }) {
  const { t } = useTranslation();
  const { formatInstant, formatLongDateWithYear, formatLocalTime } = useVenueFormat();
  const none = t("events.detail.none");
  const budget = request.budgetBand
    ? t(`bookingWidget.eventRequest.budgetBands.${request.budgetBand}`, {
        defaultValue: request.budgetBand,
      })
    : none;
  const timeRange = formatTimeRange(request.startTime, request.endTime, formatLocalTime);

  return (
    <Card>
      <dl className={styles.fields}>
        <Field label={t("events.detail.email")} value={request.guestEmail} />
        <Field label={t("events.detail.phone")} value={request.guestPhone ?? none} />
        <Field label={t("events.detail.partySize")} value={String(request.partySize)} />
        <Field
          label={t("events.detail.date")}
          value={formatLongDateWithYear(request.requestedDate)}
        />
        <Field label={t("events.detail.timeWindow")} value={timeRange ?? none} />
        <Field label={t("events.detail.occasion")} value={request.occasion ?? none} />
        <Field label={t("events.detail.budget")} value={budget} />
        <Field label={t("events.detail.notes")} value={request.notes ?? none} />
        <Field
          label={t("events.detail.received")}
          value={formatInstant(request.createdAt, { dateStyle: "medium", timeStyle: "short" })}
        />
      </dl>
    </Card>
  );
}

interface ProposalsSectionProps {
  proposals: EventProposalSummary[];
  requestId: string;
  venueId: string;
  sentLinks: Record<string, string>;
  /** Hide the readonly link input while ProposalBuilder already renders its own copy. */
  showLinkInput?: boolean;
  onLinkMinted: (proposalId: string, link: string) => void;
}

function ProposalsSection({
  proposals,
  requestId,
  venueId,
  sentLinks,
  showLinkInput = true,
  onLinkMinted,
}: ProposalsSectionProps) {
  const { t } = useTranslation();
  const { formatMoney, formatLocalTime, formatInstant } = useVenueFormat();
  const reissue = useReissueProposalLink();
  const [copiedLink, setCopiedLink] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const copyingRef = useRef(false);

  if (proposals.length === 0) return null;

  const handleCopyLink = async (proposal: EventProposalSummary) => {
    if (copyingRef.current) return;
    copyingRef.current = true;
    setCopyError(null);
    setCopiedLink(null);
    try {
      let link = sentLinks[proposal.id];
      if (!link) {
        const reissued = await reissue.mutateAsync({
          venueId,
          requestId,
          proposalId: proposal.id,
        });
        link = reissued.link;
        onLinkMinted(proposal.id, link);
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
        setCopiedLink(link);
      }
    } catch (err) {
      setCopyError(describeApiError(err, t).detail);
    } finally {
      copyingRef.current = false;
    }
  };

  return (
    <section className={styles.proposals} aria-labelledby="existing-proposals-heading">
      <Heading level={2} size={5} id="existing-proposals-heading">
        {t("events.detail.proposalsHeading")}
      </Heading>
      {copyError ? (
        <Alert variant="error" title={t("alertTitle.proposalLinkFailed")}>
          {copyError}
        </Alert>
      ) : null}
      <ul className={styles.proposalList}>
        {proposals.map((proposal) => {
          const timeRange = formatTimeRange(proposal.startTime, proposal.endTime, formatLocalTime);
          const cachedLink = sentLinks[proposal.id];
          return (
            <li key={proposal.id}>
              <Card>
                <div className={styles.proposalCard}>
                  <div className={styles.proposalHeader}>
                    <div className={styles.proposalTitleGroup}>
                      <Badge variant={proposalBadgeVariant(proposal.status)}>
                        {t(`events.proposal.status.${proposal.status}`)}
                      </Badge>
                      <Text variant="caption" color="secondary">
                        {formatInstant(proposal.createdAt, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </Text>
                    </div>
                    {proposal.status === "SENT" ? (
                      <div className={styles.proposalActions}>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={reissue.isPending}
                          onClick={() => void handleCopyLink(proposal)}
                        >
                          {cachedLink && copiedLink === cachedLink
                            ? t("events.proposal.copied")
                            : cachedLink
                              ? t("events.proposal.copyLink")
                              : t("events.proposal.generateNewLink")}
                        </Button>
                        {!cachedLink ? (
                          <Text variant="caption" color="secondary">
                            {t("events.proposal.reissueHint")}
                          </Text>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  <ul className={styles.proposalFacts}>
                    <li>
                      <Text variant="caption" color="secondary">
                        {t("events.detail.proposalSeats", { count: proposal.seatCount })}
                      </Text>
                    </li>
                    {timeRange ? (
                      <li>
                        <Text variant="caption" color="secondary">
                          {timeRange}
                        </Text>
                      </li>
                    ) : null}
                    {proposal.pricePerHeadCents !== null ? (
                      <li>
                        <Text variant="caption" color="secondary">
                          {t("events.detail.proposalPricePerHead", {
                            amount: formatMoney(proposal.pricePerHeadCents),
                          })}
                        </Text>
                      </li>
                    ) : null}
                    {proposal.minimumSpendCents !== null ? (
                      <li>
                        <Text variant="caption" color="secondary">
                          {t("events.detail.proposalMinimumSpend", {
                            amount: formatMoney(proposal.minimumSpendCents),
                          })}
                        </Text>
                      </li>
                    ) : null}
                    <li>
                      <Text variant="caption" color="secondary">
                        {t("events.detail.proposalDeposit", {
                          amount: formatMoney(proposal.depositCents),
                        })}
                      </Text>
                    </li>
                  </ul>
                  {proposal.declineNote ? (
                    <div className={styles.declineNote}>
                      <Text variant="caption" color="secondary">
                        {t("events.detail.guestDeclineNote", { note: proposal.declineNote })}
                      </Text>
                    </div>
                  ) : null}
                  {showLinkInput && cachedLink && proposal.status === "SENT" ? (
                    <Input
                      label={t("events.proposal.link")}
                      value={cachedLink}
                      readOnly
                      onFocus={(e) => e.currentTarget.select()}
                    />
                  ) : null}
                </div>
              </Card>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** One event request, in full (The Big Table owner inbox, #11811, #12878). Breadcrumb is the way back (ADR-046). */
export function EventRequestDetailPage() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const { selectedVenueId } = useVenue();
  const { focusAfter } = useFocusAfter();
  useEffect(() => focusAfter({ kind: "pageHeading" }), [focusAfter]);
  const { data, isLoading, error, refetch } = useEventRequest({ venueId: selectedVenueId, id });
  useRecordCrumb(blocksPage(error, data) ? null : (data?.guestName ?? null));
  const proposalsQuery = useEventProposals({ venueId: selectedVenueId, requestId: id });

  const failure = error ? describeApiError(error) : null;
  const loadBanner = failure && (
    <ErrorRetryBanner
      title={t("events.detail.loadFailed")}
      error={failure.detail}
      details={failure.raw}
      onRetry={() => void refetch()}
    />
  );
  if (blocksPage(error, data)) {
    return (
      <PageBody>
        {isNotFound(error) ? (
          <Text variant="body" color="secondary">
            {t("events.detail.notFound")}
          </Text>
        ) : (
          loadBanner
        )}
      </PageBody>
    );
  }

  if (isLoading || !data) {
    return (
      <PageBody>
        <SkeletonGroup>
          <Skeleton variant="card" width="100%" height={160} />
        </SkeletonGroup>
      </PageBody>
    );
  }

  return (
    <EventRequestDetailContent
      key={data.id}
      data={data}
      loadBanner={loadBanner}
      proposals={proposalsQuery.data ?? []}
      proposalsLoaded={proposalsQuery.data !== undefined}
      proposalsError={proposalsQuery.data === undefined ? proposalsQuery.error : null}
      onRetryProposals={() => void proposalsQuery.refetch()}
      selectedVenueId={selectedVenueId}
    />
  );
}

function EventRequestDetailContent({
  data,
  loadBanner,
  proposals,
  proposalsLoaded,
  proposalsError,
  onRetryProposals,
  selectedVenueId,
}: {
  data: EventRequestSummary;
  /** Shown above the request when a refresh failed; null otherwise. */
  loadBanner: ReactNode;
  proposals: EventProposalSummary[];
  /** The builder is seeded once, so it must not open before the saved draft is known. */
  proposalsLoaded: boolean;
  proposalsError: Error | null;
  onRetryProposals: () => void;
  selectedVenueId: string | null | undefined;
}) {
  const { t } = useTranslation();
  const declineMutation = useDeclineEventRequest();
  const [building, setBuilding] = useState(false);
  const [confirmDecline, setConfirmDecline] = useState(false);
  const [declineError, setDeclineError] = useState<string | null>(null);
  const [sentLinks, setSentLinks] = useState<Record<string, string>>({});
  const decliningRef = useRef(false);

  const terminal = isTerminalStatus(data.status);
  const latestProposal = proposals[0] ?? null;

  const handleConfirmDecline = async () => {
    if (!selectedVenueId || decliningRef.current) return;
    decliningRef.current = true;
    setDeclineError(null);
    try {
      await declineMutation.mutateAsync({ venueId: selectedVenueId, id: data.id });
      setConfirmDecline(false);
      setBuilding(false);
    } catch (err) {
      setDeclineError(describeApiError(err, t).detail);
    } finally {
      decliningRef.current = false;
    }
  };

  const handleProposalSent = (sent: EventProposalSent) => {
    setSentLinks((prev) => ({ ...prev, [sent.proposal.id]: sent.link }));
  };

  /** Saving a revision revokes the link sent earlier. */
  const handleProposalSaved = (proposalId: string) => {
    setSentLinks((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([id]) => id !== proposalId))
    );
  };

  return (
    <>
      <PageHeader
        title={data.guestName}
        aside={
          <>
            <EventStatusBadge status={data.status} />
            {!terminal ? (
              <Button variant="secondary" onClick={() => setConfirmDecline(true)}>
                {t("events.detail.decline")}
              </Button>
            ) : null}
            {!terminal && !building ? (
              <Button
                variant="primary"
                disabled={!proposalsLoaded}
                onClick={() => setBuilding(true)}
              >
                {t("events.buildProposal")}
              </Button>
            ) : null}
          </>
        }
      />
      <PageBody>
        {loadBanner}
        <Fields request={data} />
        {proposalsError ? (
          <ErrorRetryBanner
            title={t("events.detail.proposalsLoadFailed")}
            error={describeApiError(proposalsError, t).detail}
            onRetry={onRetryProposals}
          />
        ) : null}
        {selectedVenueId ? (
          <ProposalsSection
            proposals={proposals}
            requestId={data.id}
            venueId={selectedVenueId}
            sentLinks={sentLinks}
            showLinkInput={!building}
            onLinkMinted={(proposalId, link) =>
              setSentLinks((prev) => ({ ...prev, [proposalId]: link }))
            }
          />
        ) : null}
        {building && !terminal && selectedVenueId ? (
          <ProposalBuilder
            key={data.id}
            request={data}
            venueId={selectedVenueId}
            initialProposal={latestProposal}
            onProposalSaved={handleProposalSaved}
            onProposalSent={handleProposalSent}
          />
        ) : null}
        <Dialog
          open={confirmDecline}
          onClose={() => {
            if (!declineMutation.isPending) {
              setConfirmDecline(false);
              setDeclineError(null);
            }
          }}
          title={t("events.detail.declineDialogTitle")}
          footer={
            <Stack direction="row" gap="sm" justify="end">
              <Button
                variant="ghost"
                onClick={() => {
                  setConfirmDecline(false);
                  setDeclineError(null);
                }}
                disabled={declineMutation.isPending}
              >
                {t("events.detail.declineCancel")}
              </Button>
              <Button
                variant="primary"
                onClick={() => void handleConfirmDecline()}
                disabled={declineMutation.isPending}
              >
                {declineMutation.isPending
                  ? t("events.detail.declining")
                  : t("events.detail.declineConfirm")}
              </Button>
            </Stack>
          }
        >
          <Stack gap="sm">
            {declineError ? (
              <Alert variant="error" title={t("alertTitle.saveFailed")}>
                {declineError}
              </Alert>
            ) : null}
            <Text variant="body">
              {t("events.detail.declineDialogDescription", { guest: data.guestName })}
            </Text>
          </Stack>
        </Dialog>
      </PageBody>
    </>
  );
}

EventRequestDetailPage.displayName = "EventRequestDetailPage";
