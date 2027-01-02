import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Badge,
  Button,
  EmptyState,
  Heading,
  SegmentedControl,
  Skeleton,
  SkeletonGroup,
  Text,
} from "@mattbutlerengineering/rialto";
import type { RecoveryCase } from "@mbe/types";
import { useRecoveryCases } from "../../hooks/useRecoveryCases.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { caseSummary, isWaiting, visitLine } from "./evidence-words.js";
import { RecoveryCaseDrawer } from "./RecoveryCaseDrawer.js";
import styles from "./RecoveryInbox.module.css";

type InboxFilter = "all" | "open" | "drafted" | "closed";

const FILTER_STATUS = { open: "OPEN", drafted: "DRAFTED" } as const;

function matchesFilter(recoveryCase: RecoveryCase, filter: InboxFilter): boolean {
  if (filter === "closed") return !isWaiting(recoveryCase);
  if (!isWaiting(recoveryCase)) return false;
  return filter === "all" || recoveryCase.status === FILTER_STATUS[filter];
}

function RecoveryRow({
  recoveryCase,
  onSelect,
}: {
  recoveryCase: RecoveryCase;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const visit = visitLine(recoveryCase, useVenueFormat(), t);
  const rating = recoveryCase.evidenceSnapshot.feedback?.rating ?? null;
  const delay = recoveryCase.evidenceSnapshot.timing?.seatedDelayMinutes ?? null;

  return (
    <li>
      <Button variant="secondary" className={styles.row} onClick={() => onSelect(recoveryCase.id)}>
        <Text as="span" variant="body" color="primary">
          {caseSummary(recoveryCase, t)}
        </Text>
        {visit && (
          <Text as="span" variant="caption" color="secondary">
            {visit}
          </Text>
        )}
        <Text className={styles.meta}>
          {rating !== null && (
            <Badge variant={rating <= 2 ? "error" : "neutral"} size="sm">
              {t("recovery.rating", { rating })}
            </Badge>
          )}
          {delay !== null && delay > 0 && (
            <Badge variant="warning" size="sm">
              {t("recovery.waitDelta", { minutes: delay })}
            </Badge>
          )}
          <Badge variant={recoveryCase.status === "DRAFTED" ? "accent" : "neutral"} size="sm">
            {t(`recovery.status.${recoveryCase.status}`)}
          </Badge>
        </Text>
      </Button>
    </li>
  );
}

/** The venue's recovery cases, those still waiting first, with a quick filter and the case drawer. */
export function RecoveryInbox({ venueId }: { venueId: string }) {
  const { t } = useTranslation();
  const { data, isLoading, error, refetch } = useRecoveryCases({ venueId });
  const [filter, setFilter] = useState<InboxFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const errorDescription = error ? describeApiError(error, t) : null;
  const cases = (data ?? []).filter((c) => matchesFilter(c, filter));
  const anyCase = (data ?? []).length > 0;
  // Nothing waits: said in full, unless staff asked for a narrower list and there are cases to narrow.
  const allDone = !anyCase || (filter === "all" && !(data ?? []).some(isWaiting));
  const selected = (data ?? []).find((c) => c.id === selectedId) ?? null;

  return (
    <section aria-labelledby="recovery-desk-heading">
      <Heading level={2} size={5} id="recovery-desk-heading">
        {t("recovery.title")}
      </Heading>

      {errorDescription && (
        <div className={styles.banner}>
          <ErrorRetryBanner
            title={t("recovery.loadError")}
            error={errorDescription.detail}
            details={errorDescription.raw}
            onRetry={() => void refetch()}
          />
        </div>
      )}

      {isLoading && (
        <SkeletonGroup>
          <Skeleton variant="card" width="100%" height={72} />
        </SkeletonGroup>
      )}

      {!isLoading && anyCase && (
        <div className={styles.toolbar}>
          <SegmentedControl
            size="sm"
            value={filter}
            onChange={(id) => setFilter(id as InboxFilter)}
            segments={[
              { id: "all", label: t("recovery.filter.all") },
              { id: "open", label: t("recovery.filter.open") },
              { id: "drafted", label: t("recovery.filter.drafted") },
              { id: "closed", label: t("recovery.filter.closed") },
            ]}
          />
        </div>
      )}

      {!isLoading && !errorDescription && allDone && (
        <EmptyState
          illustration="caught-up"
          kind="cleared"
          variant="flat"
          heading={t("recovery.empty.heading")}
          description={t("recovery.empty.description")}
        />
      )}

      {!isLoading && anyCase && !allDone && cases.length === 0 && (
        <EmptyState
          illustration="recovery"
          kind="no-results"
          size="sm"
          variant="flat"
          heading={t("recovery.empty.filtered")}
          description={t("recovery.empty.filteredDescription")}
          action={
            <Button variant="secondary" size="sm" onClick={() => setFilter("all")}>
              {t("recovery.empty.clearFilter")}
            </Button>
          }
        />
      )}

      {cases.length > 0 && (
        <ul className={styles.list} aria-label={t("recovery.listLabel")}>
          {cases.map((c) => (
            <RecoveryRow key={c.id} recoveryCase={c} onSelect={setSelectedId} />
          ))}
        </ul>
      )}

      <RecoveryCaseDrawer
        venueId={venueId}
        recoveryCase={selected}
        open={selected !== null}
        onClose={() => setSelectedId(null)}
      />
    </section>
  );
}
