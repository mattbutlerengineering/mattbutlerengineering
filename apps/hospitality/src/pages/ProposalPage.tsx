import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Button,
  Card,
  Divider,
  EmptyState,
  Heading,
  Stack,
  Text,
} from "@mattbutlerengineering/rialto";
import type { FloorPlan, FloorPlanLayout, Table, TableShapeMetadata } from "@mbe/types";
import { describeCancellationPolicy } from "@mbe/cancellation-policy";
import { ApiClientError, type ProposalAcceptResult, type ProposalData } from "@mbe/api-client";
import { ProposalAccept, type ProposalAcceptProps } from "./ProposalAccept.js";
import { usePublicApiClient } from "../hooks/usePublicApiClient.js";
import { useDocumentTitle } from "../hooks/useDocumentTitle.js";
import { PageHeader } from "../components/PageHeader.js";
import {
  WidgetLocaleScope,
  WidgetLocalePicker,
  VenueThemeScope,
} from "../components/booking-widget/index.js";
import { VenueLocation } from "../components/manage-reservation/VenueLocation.js";
import { FloorPlanCanvas } from "../components/floor-plan/index.js";
import type { TableDisplayStatus } from "../components/floor-plan/table-status.js";
import {
  formatCurrencyFromCents,
  formatLocalTime,
  formatLongDateWithYear,
} from "../utils/format.js";
import { ErrorPage } from "../components/error-page/ErrorPage.js";
import { isBusyError } from "../components/error-page/is-busy-error.js";
import styles from "./ProposalPage.module.css";

const API_BASE = import.meta.env.VITE_API_URL ?? "";

class ProposalLoadError extends Error {
  constructor(public readonly type: "notFound" | "busy" | "error") {
    super(type);
    this.name = "ProposalLoadError";
  }
}

const NO_OP = () => undefined;
const TABLE_NAMES_SHOWN = 6;

function toFloorPlan(plan: NonNullable<ProposalData["floorPlan"]>): FloorPlan {
  return {
    id: plan.id,
    venueId: "",
    name: plan.name,
    isActive: true,
    layoutJson: plan.layoutJson as FloorPlanLayout,
    createdAt: "",
    updatedAt: "",
  };
}

function toTable(table: ProposalData["tables"][number]): Table {
  return {
    id: table.id,
    name: table.name,
    tableNumber: null,
    capacity: table.capacity,
    minCovers: 1,
    maxCovers: null,
    location: null,
    isActive: true,
    priority: 0,
    status: "AVAILABLE",
    venueId: null,
    floorPlanId: table.floorPlanId,
    shapeMetadata: table.shapeMetadata as TableShapeMetadata | null,
    createdAt: "",
    updatedAt: "",
  };
}

function formatProposalTimeRange(
  startTime: string | null | undefined,
  endTime: string | null | undefined,
  locale: string
): string | null {
  if (!startTime) return null;
  if (!endTime) return formatLocalTime(startTime, locale);
  return `${formatLocalTime(startTime, locale)} – ${formatLocalTime(endTime, locale)}`;
}

function StatePage({
  heading,
  description,
  action,
}: {
  heading: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <main>
      <Stack align="center" justify="center" style={{ minHeight: "100vh", padding: "2rem" }}>
        <EmptyState
          variant="elevated"
          headingLevel={1}
          heading={heading}
          description={description}
          action={action}
        />
      </Stack>
    </main>
  );
}

/** Login-free proposal at /p/:token for The Big Table (#11813). Read-only; the token is the only credential. */
export function ProposalPage() {
  return (
    <WidgetLocaleScope>
      <ProposalPageContent />
    </WidgetLocaleScope>
  );
}

const isLinkOver = (error: unknown): boolean =>
  error instanceof ProposalLoadError && error.type === "notFound";

/** Paid, but the webhook that accepts the proposal has not landed yet. */
const isUnsettled = (status: ProposalData["status"] | undefined): boolean =>
  status === "SENT" || status === "EXPIRED";

function ProposalPageContent() {
  const { t, i18n } = useTranslation();
  const { token = "" } = useParams();
  const api = usePublicApiClient({ baseUrl: API_BASE, maxRetries: 3 });
  const [awaiting, setAwaiting] = useState(false);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["proposal", token],
    queryFn: async (): Promise<ProposalData> => {
      try {
        return await api.reservations.getProposal(token);
      } catch (err) {
        if (isBusyError(err)) throw new ProposalLoadError("busy");
        // A client error means the token itself is bad; a server or network failure is transient.
        if (err instanceof ApiClientError && err.statusCode < 500) {
          throw new ProposalLoadError("notFound");
        }
        throw new ProposalLoadError("error");
      }
    },
    // A replaced link stays over: a later read that fails in passing would bring its terms back.
    enabled: (query) => token !== "" && (awaiting || !isLinkOver(query.state.error)),
    retry: false,
    // Guests keep an offer open for days, while the venue may revise or withdraw it.
    refetchOnWindowFocus: true,
    // After paying, the deposit capture arrives by webhook: poll until the proposal turns ACCEPTED.
    refetchInterval: (query) => (awaiting && isUnsettled(query.state.data?.status) ? 2000 : false),
  });
  const confirming = awaiting && isUnsettled(data?.status);
  const settle = () => {
    setAwaiting(true);
    void refetch();
  };
  const reloadWithoutPolling = () => {
    setAwaiting(false);
    void refetch();
  };

  useDocumentTitle(
    data
      ? t("proposalPage.venueDocumentTitle", { venue: data.venue.name })
      : t("proposalPage.documentTitle")
  );

  if (isLoading || (token !== "" && !data && !error)) {
    return (
      <main>
        <div role="status">
          <PageHeader title={t("proposalPage.loading")} />
        </div>
      </main>
    );
  }

  if (!data || (isLinkOver(error) && !awaiting)) {
    if (error instanceof ProposalLoadError && error.type === "busy") {
      return (
        <main>
          <ErrorPage
            kind="busy"
            action={<Button onClick={() => void refetch()}>{t("errorPage.busy.action")}</Button>}
          />
        </main>
      );
    }
    if (error instanceof ProposalLoadError && error.type === "notFound") {
      return (
        <StatePage
          heading={t("proposalPage.notFoundHeading")}
          description={t("proposalPage.notFoundDescription")}
        />
      );
    }
    return (
      <StatePage
        heading={t("proposalPage.errorHeading")}
        description={t("proposalPage.errorDescription")}
        action={<Button onClick={() => void refetch()}>{t("proposalPage.retry")}</Button>}
      />
    );
  }

  const money = (cents: number) =>
    formatCurrencyFromCents(cents, data.venue.currencyCode, i18n.language);
  const dateLabel = formatLongDateWithYear(data.date, i18n.language);
  const timeRange = formatProposalTimeRange(data.startTime, data.endTime, i18n.language);
  const planTables = data.tables.filter((table) => table.floorPlanId === data.floorPlan?.id);
  const highlight = new Map<string, TableDisplayStatus>(
    data.tables.map((table) => [table.id, "reserved-soon"])
  );
  // Name the first few tables held; a long arrangement ends in a count, not a wall of names.
  const shownTables = data.tables.slice(0, TABLE_NAMES_SHOWN).map((table) => table.name);
  const hiddenTables = data.tables.length - shownTables.length;
  const tableNames =
    shownTables.length === 0
      ? ""
      : hiddenTables > 0
        ? t("proposalPage.tablesAndMore", { names: shownTables.join(", "), count: hiddenTables })
        : shownTables.join(", ");
  // Still open: the quote carries the decision. Answered: the quote stays, the outcome follows it.
  // Keyed on status alone, so a guest mid-payment keeps the same mounted form while it confirms.
  const open = data.status === "SENT";
  const dueToday = data.depositCents > 0 ? money(data.depositCents) : null;
  const cancellationTerms =
    data.depositCents > 0 && data.venue.cancellationPolicy
      ? describeCancellationPolicy({
          depositAmountCents: data.depositCents,
          freeCancellationHours: data.venue.cancellationPolicy.freeCancellationHours,
          lateCancellationFeePercent: data.venue.cancellationPolicy.lateCancellationFeePercent,
          noShowFeePercent: data.venue.cancellationPolicy.noShowFeePercent,
        })
      : null;

  const outcome =
    // A paid guest whose event has just begun reads "confirming", never "expired".
    confirming && data.status === "EXPIRED" ? null : (
      <ProposalOutcome
        data={data}
        timeRange={timeRange}
        money={money}
        dateLabel={dateLabel}
        dueToday={dueToday}
        onAccept={() => api.reservations.acceptProposal(token)}
        onDecline={(note, options) => api.reservations.declineProposal(token, note, options)}
        onSettled={settle}
        onDeclined={reloadWithoutPolling}
      />
    );

  return (
    <VenueThemeScope theme={data.venue.theme}>
      <main className={styles.page}>
        <Stack gap="lg" className={styles.column}>
          <Stack direction="row" justify="end">
            <WidgetLocalePicker />
          </Stack>

          <PageHeader title={t("proposalPage.heading", { venue: data.venue.name })} />

          <div className={styles.layout}>
            <Card
              role="group"
              aria-label={t("proposalPage.cardLabel", { venue: data.venue.name })}
              data-testid="proposal-card"
              className={styles.details}
            >
              <Stack gap="md" className={styles.cardInset}>
                <Heading level={2} size={6}>
                  {t("proposalPage.detailsTitle")}
                </Heading>
                <dl className={styles.facts}>
                  <Fact label={t("proposalPage.summaryDate")} value={dateLabel} />
                  {timeRange ? (
                    <Fact label={t("proposalPage.summaryTime")} value={timeRange} />
                  ) : null}
                  <Fact
                    label={t("proposalPage.summarySeats")}
                    value={t("proposalPage.seats", { count: data.seatCount })}
                  />
                </dl>
                {tableNames ? (
                  <div className={styles.tables}>
                    <Text variant="caption" color="secondary">
                      {t("proposalPage.summaryTables")}
                    </Text>
                    <Text variant="body">{tableNames}</Text>
                  </div>
                ) : null}
                {data.venue.address ? (
                  <VenueLocation venueName={data.venue.name} address={data.venue.address} />
                ) : null}
                {data.venue.phone ? (
                  <a className={styles.call} href={`tel:${data.venue.phone}`}>
                    {t("manageReservation.call", { venue: data.venue.name })}
                  </a>
                ) : null}
              </Stack>
            </Card>

            <section aria-labelledby="proposal-quote-title" className={styles.decision}>
              <Stack gap="md">
                <Card variant="elevated">
                  <Stack gap="md" className={styles.cardInset}>
                    <Heading level={2} size={6} id="proposal-quote-title">
                      {t("proposalPage.quoteTitle")}
                    </Heading>
                    <dl className={styles.terms}>
                      {data.pricePerHeadCents !== null ? (
                        // Per guest only: seats are table capacity, not the party size the venue bills on.
                        <TermRow
                          label={t("proposalPage.pricePerHead")}
                          value={money(data.pricePerHeadCents)}
                        />
                      ) : null}
                      {data.minimumSpendCents !== null ? (
                        <TermRow
                          label={t("proposalPage.minimumSpend")}
                          value={money(data.minimumSpendCents)}
                        />
                      ) : null}
                    </dl>
                    {open && dueToday && !confirming ? (
                      <>
                        <Divider spacing="compact" />
                        <div className={styles.due}>
                          <Text variant="body" className={styles.dueLabel}>
                            {t("proposalPage.dueToday")}
                          </Text>
                          <Text as="p" variant="display" className={styles.dueAmount}>
                            {dueToday}
                          </Text>
                          <Text variant="caption" color="secondary">
                            {t("proposalPage.dueTodayNote")}
                          </Text>
                        </div>
                        <div className={styles.policy} data-testid="proposal-cancellation-terms">
                          {cancellationTerms?.kind === "free-window" ? (
                            <>
                              <Text variant="label" as="h3">
                                {t("bookingWidget.payment.cancellationPolicy")}
                              </Text>
                              <Text variant="caption" color="secondary">
                                {t("bookingWidget.cancellationTerms", {
                                  count: cancellationTerms.freeHours,
                                  lateFeePercent: cancellationTerms.lateFeePercent,
                                  lateFee: money(cancellationTerms.lateFeeAmountCents),
                                  noShowFeePercent: cancellationTerms.noShowFeePercent,
                                  noShowFee: money(cancellationTerms.noShowFeeAmountCents),
                                })}
                              </Text>
                            </>
                          ) : (
                            <Text variant="caption" color="secondary">
                              {t("proposalPage.noCancellationFees")}
                            </Text>
                          )}
                        </div>
                      </>
                    ) : null}
                    {open ? outcome : null}
                  </Stack>
                </Card>
                {open ? null : outcome}
                {confirming ? (
                  <Alert variant="info" title={t("alertTitle.depositConfirming")}>
                    {t("proposalPage.confirmingDeposit")}
                  </Alert>
                ) : null}
              </Stack>
            </section>

            {data.floorPlan ? (
              <Card className={styles.plan}>
                <div
                  className={styles.canvas}
                  role="group"
                  aria-label={t("proposalPage.arrangementLabel")}
                >
                  <FloorPlanCanvas
                    floorPlan={toFloorPlan(data.floorPlan)}
                    tables={planTables.map(toTable)}
                    tableStatuses={highlight}
                    onTableMove={NO_OP}
                    onTableSelect={NO_OP}
                    selectedTableId={null}
                    readOnly
                  />
                </div>
              </Card>
            ) : null}
          </div>
        </Stack>
      </main>
    </VenueThemeScope>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.fact}>
      <dt>
        <Text variant="caption" color="secondary">
          {label}
        </Text>
      </dt>
      <dd className={styles.factValue}>{value}</dd>
    </div>
  );
}

function TermRow({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.termRow}>
      <dt>
        <Text variant="body" color="secondary">
          {label}
        </Text>
      </dt>
      <dd className={styles.termValue}>
        <Text variant="body">{value}</Text>
      </dd>
    </div>
  );
}

function ProposalOutcome({
  data,
  timeRange,
  money,
  dateLabel,
  dueToday,
  onAccept,
  onDecline,
  onSettled,
  onDeclined,
}: {
  data: ProposalData;
  timeRange: string | null;
  money: (cents: number) => string;
  dateLabel: string;
  dueToday: string | null;
  onAccept: () => Promise<ProposalAcceptResult>;
  onDecline: NonNullable<ProposalAcceptProps["onDecline"]>;
  onSettled: () => void;
  onDeclined: () => void;
}) {
  const { t } = useTranslation();
  if (data.status === "ACCEPTED") {
    return (
      // A page state, not a save confirmation: the link reads ACCEPTED on every return visit, so a
      // Toast would vanish with the answer (ADR-057 rule 6 exception).
      <Card>
        <Stack gap="sm" role="status" className={styles.cardInset}>
          <Text variant="label" color="success">
            {t("proposalPage.acceptedHeading")}
          </Text>
          <Text variant="body">{t("proposalPage.acceptedDescription")}</Text>
          <dl className={styles.terms}>
            <TermRow label={t("proposalPage.summaryVenue")} value={data.venue.name} />
            <TermRow label={t("proposalPage.summaryDate")} value={dateLabel} />
            {timeRange ? <TermRow label={t("proposalPage.summaryTime")} value={timeRange} /> : null}
            <TermRow
              label={t("proposalPage.summarySeats")}
              value={t("proposalPage.seats", { count: data.seatCount })}
            />
            {data.depositCents > 0 ? (
              <TermRow
                label={t("proposalPage.summaryDepositPaid")}
                value={money(data.depositCents)}
              />
            ) : null}
          </dl>
        </Stack>
      </Card>
    );
  }
  if (data.status === "EXPIRED") {
    return (
      <Alert variant="warning" title={t("proposalPage.expiredHeading")}>
        {t("proposalPage.expiredDescription")}
      </Alert>
    );
  }
  if (data.status === "CHANGES_REQUESTED") {
    return (
      <Alert variant="info" title={t("proposalPage.changesRequestedHeading")}>
        {t("proposalPage.changesRequestedDescription")}
      </Alert>
    );
  }
  if (data.status === "DECLINED") {
    return (
      <Alert variant="info" title={t("proposalPage.declinedHeading")}>
        {t("proposalPage.declinedDescription")}
      </Alert>
    );
  }
  return (
    <ProposalAccept
      dueToday={dueToday}
      onAccept={onAccept}
      onDecline={onDecline}
      onSettled={onSettled}
      onDeclined={onDeclined}
    />
  );
}

ProposalPage.displayName = "ProposalPage";
