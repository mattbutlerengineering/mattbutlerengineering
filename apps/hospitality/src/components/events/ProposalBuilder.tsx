import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Card, Heading, Input, Text } from "@mattbutlerengineering/rialto";
import type { EventProposalBody, EventRequestSummary } from "@mbe/types/schemas";
import { useSaveEventProposal, useSendEventProposal } from "../../hooks/useEventRequests.js";
import { useFloorPlans } from "../../hooks/useFloorPlans.js";
import { useTables } from "../../hooks/useTables.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { FloorPlanCanvas } from "../floor-plan/index.js";
import styles from "./ProposalBuilder.module.css";

export interface ProposalBuilderProps {
  request: Pick<EventRequestSummary, "id" | "partySize">;
  venueId: string;
}

/** Dollars typed by the owner to integer cents; undefined when blank or not a number. */
function toCents(input: string): number | undefined {
  const value = Number.parseFloat(input.replace(",", "."));
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : undefined;
}

/**
 * The Big Table (#11812): snap tables into one arrangement for a request, with a live
 * seat count and terms. Works on table ids only; the real floor plan is never mutated
 * (the canvas is read-only).
 */
export function ProposalBuilder({ request, venueId }: ProposalBuilderProps) {
  const { t } = useTranslation();
  const { data: tables = [] } = useTables({ venueId, activeOnly: true });
  const { data: plans = [] } = useFloorPlans({ venueId });
  const save = useSaveEventProposal();
  const send = useSendEventProposal();

  const [picked, setPicked] = useState<readonly string[]>([]);
  const [lastToggled, setLastToggled] = useState<string | null>(null);
  const [price, setPrice] = useState("");
  const [minimumSpend, setMinimumSpend] = useState("");
  const [deposit, setDeposit] = useState("0");
  const [link, setLink] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const activePlan = plans.find((plan) => plan.isActive) ?? plans[0];
  const seatCount = tables
    .filter((table) => picked.includes(table.id))
    .reduce((sum, table) => sum + table.capacity, 0);

  const toggle = (tableId: string) => {
    setPicked((current) =>
      current.includes(tableId) ? current.filter((id) => id !== tableId) : [...current, tableId]
    );
    setLastToggled(tableId);
    setSaved(false);
    setLink(null);
  };

  const body = (): EventProposalBody => ({
    tableIds: [...picked],
    ...(toCents(price) !== undefined ? { pricePerHeadCents: toCents(price) } : {}),
    ...(toCents(minimumSpend) !== undefined ? { minimumSpendCents: toCents(minimumSpend) } : {}),
    depositCents: toCents(deposit) ?? 0,
  });

  const run = async (andSend: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const proposal = await save.mutateAsync({ venueId, requestId: request.id, body: body() });
      setSaved(true);
      if (andSend) {
        const sent = await send.mutateAsync({
          venueId,
          requestId: request.id,
          proposalId: proposal.id,
        });
        setLink(sent.link);
      }
    } catch (failure) {
      setError(describeApiError(failure).detail);
    } finally {
      setBusy(false);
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

        <ul className={styles.tables} aria-label={t("events.proposal.tables")}>
          {tables.map((table) => (
            <li key={table.id}>
              <Button
                variant={picked.includes(table.id) ? "primary" : "secondary"}
                size="sm"
                aria-pressed={picked.includes(table.id)}
                onClick={() => toggle(table.id)}
              >
                {t("events.proposal.tableOption", { name: table.name, seats: table.capacity })}
              </Button>
            </li>
          ))}
        </ul>

        <Text variant="body" role="status" aria-live="polite">
          {t("events.proposal.seats", { seats: seatCount, party: request.partySize })}
        </Text>
        {!empty && seatCount < request.partySize ? (
          <Alert variant="warning" title={t("alertTitle.proposalShort")}>
            {t("events.proposal.short")}
          </Alert>
        ) : null}

        <div className={styles.terms}>
          <Input
            label={t("events.proposal.price")}
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
          <Input
            label={t("events.proposal.minimum")}
            inputMode="decimal"
            value={minimumSpend}
            onChange={(e) => setMinimumSpend(e.target.value)}
          />
          <Input
            label={t("events.proposal.deposit")}
            inputMode="decimal"
            value={deposit}
            onChange={(e) => setDeposit(e.target.value)}
          />
        </div>

        {error ? (
          <Alert variant="error" title={t("alertTitle.proposalLinkFailed")}>
            {error}
          </Alert>
        ) : null}
        {link ? (
          <div className={styles.link}>
            <Text variant="caption" color="secondary">
              {t("events.proposal.linkNote")}
            </Text>
            <Input
              label={t("events.proposal.link")}
              value={link}
              readOnly
              onFocus={(e) => e.currentTarget.select()}
            />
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
