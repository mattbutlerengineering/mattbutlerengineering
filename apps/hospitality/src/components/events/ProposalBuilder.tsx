import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Card, Heading, Input, Text } from "@mattbutlerengineering/rialto";
import { tableMaxCovers } from "@mbe/types";
import type {
  EventProposalBody,
  EventProposalSent,
  EventProposalSummary,
  EventRequestSummary,
} from "@mbe/types/schemas";
import { eventEndMinute, resolveEventTimePair } from "@mbe/types/schemas";
import { useSaveEventProposal, useSendEventProposal } from "../../hooks/useEventRequests.js";
import { useFloorPlans } from "../../hooks/useFloorPlans.js";
import { useTables } from "../../hooks/useTables.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { FloorPlanCanvas } from "../floor-plan/index.js";
import { centsToAmount, parseAmountToCents } from "./parse-amount.js";
import styles from "./ProposalBuilder.module.css";

export interface ProposalBuilderProps {
  request: Pick<EventRequestSummary, "id" | "partySize" | "startTime" | "endTime">;
  venueId: string;
  /** Latest existing proposal to prefill the builder when revising. */
  initialProposal?: EventProposalSummary | null;
  /** Fired after each save, which revokes any link sent earlier for that proposal. */
  onProposalSaved?: (proposalId: string) => void;
  /** Fired with the one-time link when a proposal is sent. */
  onProposalSent?: (sent: EventProposalSent) => void;
}

/**
 * The Big Table (#11812): snap tables into one arrangement for a request, with a live
 * seat count, event time window, and terms. Works on table ids only; the real floor plan
 * is never mutated (the canvas is read-only).
 */
export function ProposalBuilder({
  request,
  venueId,
  initialProposal,
  onProposalSaved,
  onProposalSent,
}: ProposalBuilderProps) {
  const { t } = useTranslation();
  const { currency } = useVenueFormat();
  const tablesRead = useTables({ venueId, activeOnly: true });
  const tables = tablesRead.data ?? [];
  const { data: plans = [] } = useFloorPlans({ venueId });
  const save = useSaveEventProposal();
  const send = useSendEventProposal();

  const [pickedRaw, setPicked] = useState<readonly string[]>(() => initialProposal?.tableIds ?? []);
  const [lastToggled, setLastToggled] = useState<string | null>(null);
  const [prefill] = useState(() => resolveEventTimePair(initialProposal ?? {}, request));
  const [startTime, setStartTime] = useState(prefill.startTime ?? "");
  const [endTime, setEndTime] = useState(prefill.endTime ?? "");
  const [price, setPrice] = useState(() =>
    centsToAmount(initialProposal?.pricePerHeadCents, currency)
  );
  const [minimumSpend, setMinimumSpend] = useState(() =>
    centsToAmount(initialProposal?.minimumSpendCents, currency)
  );
  const [deposit, setDeposit] = useState(() =>
    initialProposal ? centsToAmount(initialProposal.depositCents, currency) : "0"
  );
  const [link, setLink] = useState<string | null>(null);
  const [emailSent, setEmailSent] = useState<boolean | undefined>(undefined);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submittingRef = useRef(false);

  // Ids that are no longer an active table (deactivated, deleted) cannot be seen or unselected,
  // and the server rejects them, so they are dropped once the tables have loaded (#14409).
  const picked = tablesRead.data
    ? pickedRaw.filter((id) => tables.some((table) => table.id === id))
    : pickedRaw;

  const activePlan = plans.find((plan) => plan.isActive) ?? plans[0];
  const seatCount = tables
    .filter((table) => picked.includes(table.id))
    .reduce((sum, table) => sum + tableMaxCovers(table), 0);

  /** What was saved or sent no longer says what is on screen, so neither is offered any more. */
  const markChanged = () => {
    setSaved(false);
    setLink(null);
    setCopied(false);
  };

  const toggle = (tableId: string) => {
    // The floor plan cannot be disabled, and a send under way must match what is on screen.
    if (submittingRef.current) return;
    setPicked((current) =>
      current.includes(tableId) ? current.filter((id) => id !== tableId) : [...current, tableId]
    );
    setLastToggled(tableId);
    markChanged();
  };

  const trimmedStart = startTime.trim();
  const trimmedEnd = endTime.trim();
  const endIsBeforeStart =
    trimmedStart !== "" && trimmedEnd !== "" && eventEndMinute(trimmedStart, trimmedEnd) === null;
  const timeError =
    trimmedEnd !== "" && trimmedStart === ""
      ? t("events.proposal.startTimeRequired")
      : endIsBeforeStart
        ? t("events.proposal.endTimeAfterStart")
        : null;

  const isUnreadable = (amount: string) =>
    amount.trim() !== "" && parseAmountToCents(amount, currency) === null;
  const amountError = [price, minimumSpend, deposit].some(isUnreadable)
    ? t("timeline.deposit.invalidAmount")
    : null;

  const body = (): EventProposalBody => {
    const pricePerHeadCents = parseAmountToCents(price, currency);
    const minimumSpendCents = parseAmountToCents(minimumSpend, currency);
    return {
      tableIds: [...picked],
      ...(trimmedStart ? { startTime: trimmedStart } : {}),
      ...(trimmedEnd ? { endTime: trimmedEnd } : {}),
      ...(pricePerHeadCents !== null ? { pricePerHeadCents } : {}),
      ...(minimumSpendCents !== null ? { minimumSpendCents } : {}),
      depositCents: parseAmountToCents(deposit, currency) ?? 0,
    };
  };

  const run = async (andSend: boolean) => {
    if (submittingRef.current) return;
    const invalid = timeError ?? amountError;
    if (invalid) {
      setError(invalid);
      return;
    }
    submittingRef.current = true;
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const proposal = await save.mutateAsync({ venueId, requestId: request.id, body: body() });
      setSaved(true);
      // The save revoked any link sent earlier, so it must not be offered again.
      setLink(null);
      setEmailSent(undefined);
      onProposalSaved?.(proposal.id);
      if (andSend) {
        const sent = await send.mutateAsync({
          venueId,
          requestId: request.id,
          proposalId: proposal.id,
        });
        setLink(sent.link);
        setEmailSent(sent.emailSent);
        onProposalSent?.(sent);
      }
    } catch (failure) {
      setError(describeApiError(failure).detail);
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  };

  const copyLink = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const empty = picked.length === 0;

  return (
    <Card>
      <section className={styles.builder} aria-labelledby="proposal-builder-heading">
        <Heading level={2} size={4} id="proposal-builder-heading">
          {t("events.proposal.title")}
        </Heading>

        {activePlan ? (
          <div className={styles.canvas}>
            <FloorPlanCanvas
              floorPlan={activePlan}
              tables={tables}
              onTableMove={() => undefined}
              onTableSelect={(id) => id && toggle(id)}
              selectedTableId={lastToggled}
              readOnly
            />
          </div>
        ) : null}

        {tablesRead.error ? (
          <ErrorRetryBanner
            title={t("alertTitle.tablesLoadFailed")}
            error={describeApiError(tablesRead.error).detail}
            details={describeApiError(tablesRead.error).raw}
            onRetry={() => void tablesRead.refetch()}
          />
        ) : null}

        <ul className={styles.tables} aria-label={t("events.proposal.tables")}>
          {tables.map((table) => (
            <li key={table.id}>
              <Button
                variant={picked.includes(table.id) ? "primary" : "secondary"}
                size="sm"
                aria-pressed={picked.includes(table.id)}
                disabled={busy}
                onClick={() => toggle(table.id)}
              >
                {t("events.proposal.tableOption", {
                  name: table.name,
                  seats: tableMaxCovers(table),
                })}
              </Button>
            </li>
          ))}
        </ul>

        <Text variant="body" role="status" aria-live="polite">
          {tablesRead.data &&
            t("events.proposal.seats", { seats: seatCount, party: request.partySize })}
        </Text>
        {tablesRead.data && !empty && seatCount < request.partySize ? (
          <Alert variant="warning" title={t("alertTitle.proposalShort")}>
            {t("events.proposal.short")}
          </Alert>
        ) : null}

        <div className={styles.timeRow}>
          <Input
            label={t("events.proposal.startTime")}
            type="time"
            value={startTime}
            disabled={busy}
            onChange={(e) => {
              setStartTime(e.target.value);
              markChanged();
            }}
            error={Boolean(trimmedEnd !== "" && trimmedStart === "")}
            hint={
              trimmedEnd !== "" && trimmedStart === ""
                ? t("events.proposal.startTimeRequired")
                : undefined
            }
          />
          <Input
            label={t("events.proposal.endTime")}
            type="time"
            value={endTime}
            disabled={busy}
            onChange={(e) => {
              setEndTime(e.target.value);
              markChanged();
            }}
            error={endIsBeforeStart}
            hint={endIsBeforeStart ? t("events.proposal.endTimeAfterStart") : undefined}
          />
        </div>

        <div className={styles.terms}>
          <Input
            label={t("events.proposal.price")}
            inputMode="decimal"
            value={price}
            disabled={busy}
            onChange={(e) => {
              setPrice(e.target.value);
              markChanged();
            }}
            error={isUnreadable(price)}
            hint={isUnreadable(price) ? t("timeline.deposit.invalidAmount") : undefined}
          />
          <Input
            label={t("events.proposal.minimum")}
            inputMode="decimal"
            value={minimumSpend}
            disabled={busy}
            onChange={(e) => {
              setMinimumSpend(e.target.value);
              markChanged();
            }}
            error={isUnreadable(minimumSpend)}
            hint={isUnreadable(minimumSpend) ? t("timeline.deposit.invalidAmount") : undefined}
          />
          <Input
            label={t("events.proposal.deposit")}
            inputMode="decimal"
            value={deposit}
            disabled={busy}
            onChange={(e) => {
              setDeposit(e.target.value);
              markChanged();
            }}
            error={isUnreadable(deposit)}
            hint={isUnreadable(deposit) ? t("timeline.deposit.invalidAmount") : undefined}
          />
        </div>

        {error ? (
          <Alert variant="error" title={t("alertTitle.proposalLinkFailed")}>
            {error}
          </Alert>
        ) : null}
        {link ? (
          <div className={styles.link}>
            {emailSent === true ? (
              <Text variant="caption" role="status">
                {t("events.proposal.emailed")}
              </Text>
            ) : null}
            {emailSent === false ? (
              <Alert variant="warning" title={t("alertTitle.proposalNotEmailed")}>
                {t("events.proposal.emailFailed")}
              </Alert>
            ) : null}
            <Text variant="caption" color="secondary">
              {t("events.proposal.linkNote")}
            </Text>
            <div className={styles.linkRow}>
              <Input
                label={t("events.proposal.link")}
                value={link}
                readOnly
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button variant="secondary" size="sm" onClick={() => void copyLink()}>
                {copied ? t("events.proposal.copied") : t("events.proposal.copyLink")}
              </Button>
            </div>
          </div>
        ) : null}

        {saved && !link ? (
          <Text variant="caption" role="status">
            {t("events.proposal.saved")}
          </Text>
        ) : null}

        <div className={styles.actions}>
          <Button variant="secondary" disabled={empty || busy} onClick={() => void run(false)}>
            {t("events.proposal.saveDraft")}
          </Button>
          <Button variant="primary" disabled={empty || busy} onClick={() => void run(true)}>
            {t("events.proposal.send")}
          </Button>
        </div>
      </section>
    </Card>
  );
}

ProposalBuilder.displayName = "ProposalBuilder";
