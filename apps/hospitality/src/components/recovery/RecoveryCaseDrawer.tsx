import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { TFunction } from "i18next";
import {
  Badge,
  Button,
  Drawer,
  Heading,
  Stack,
  Text,
  TextArea,
} from "@mattbutlerengineering/rialto";
import type { RecoveryCase, RecoveryCaseStatus, TableStatus } from "@mbe/types";
import { useUpdateRecoveryCase } from "../../hooks/useRecoveryCases.js";
import { useReservationById } from "../../hooks/useReservationById.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { formatCurrencyFromCents } from "../../utils/format.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { isNotFound } from "../../lib/blocks-page.js";
import { depositStatusWord } from "../timeline/status-keys.js";
import { tableStatusWord } from "../timeline/table-status-menu.js";
import {
  caseSummary,
  EVENT_TIME,
  eventWord,
  humanize,
  tagWords,
  visitLine,
  waitlistWord,
} from "./evidence-words.js";
import { ConfirmButton } from "../ConfirmButton.js";
import styles from "./RecoveryCaseDrawer.module.css";

export interface RecoveryCaseDrawerProps {
  venueId: string;
  recoveryCase: RecoveryCase | null;
  open: boolean;
  onClose: () => void;
}

/** A plain, factual starting point; the host edits it before anything is saved. */
function buildDraftReply(recoveryCase: RecoveryCase, t: TFunction): string {
  const delay = recoveryCase.evidenceSnapshot.timing?.seatedDelayMinutes;
  const lines = [t("recovery.draft.opening")];
  if (typeof delay === "number" && delay > 0) {
    lines.push(t("recovery.draft.late", { minutes: delay }));
  }
  lines.push(t("recovery.draft.closing"));
  return lines.join(" ");
}

function EvidenceSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.section}>
      <Heading level={3} size={5}>
        {title}
      </Heading>
      {children}
    </section>
  );
}

/** A link alone would not say why the guest never sat down. */
const NEVER_SAT = new Set(["CANCELLED", "NO_SHOW"]);

/**
 * The booking names the guest and how to reach them, which the case does not. Reads the booking
 * as it is now, since the case's date is frozen at its creation; that date only stands in when the
 * server can't say. Still loading, or not found (another venue's id), shows nothing.
 */
function BookingLink({ reservationId, caseDate }: { reservationId: string; caseDate: string }) {
  const { t } = useTranslation();
  const { data: booking, error } = useReservationById(reservationId);
  if (!booking && (!error || isNotFound(error))) return null;
  return (
    <>
      {booking && NEVER_SAT.has(booking.status) && (
        <Text variant="body" color="secondary">
          {t("recovery.drawer.bookingState", { state: t(`reservations.status.${booking.status}`) })}
        </Text>
      )}
      <Link
        className={styles.link}
        to={`/timeline?date=${booking?.date ?? caseDate}&selected=${reservationId}`}
      >
        {t("waitlist.announce.viewOnTimeline")}
      </Link>
    </>
  );
}

function Evidence({ recoveryCase }: { recoveryCase: RecoveryCase }) {
  const { t } = useTranslation();
  const fmt = useVenueFormat();
  const evidence = recoveryCase.evidenceSnapshot;
  const { feedback, reservation, deposit, reservationEvents, tableEvents, waitlistEntries } =
    evidence;

  return (
    <Stack gap="md">
      <Text variant="body" color="primary">
        {caseSummary(recoveryCase, t)}
      </Text>
      {reservation && (
        <div className={styles.visit}>
          <Text variant="body" color="secondary">
            {visitLine(recoveryCase, fmt, t)}
          </Text>
          <BookingLink reservationId={reservation.id} caseDate={reservation.date} />
        </div>
      )}
      {feedback && (
        <EvidenceSection title={t("recovery.drawer.feedback")}>
          <Badge variant={feedback.rating <= 2 ? "error" : "neutral"} size="sm">
            {t("recovery.rating", { rating: feedback.rating })}
          </Badge>
          {feedback.tags.length > 0 && (
            <Text variant="caption" color="secondary">
              {tagWords(feedback.tags, t)}
            </Text>
          )}
          {feedback.comment && (
            <Text variant="body" color="secondary">
              {feedback.comment}
            </Text>
          )}
        </EvidenceSection>
      )}
      {reservationEvents.length > 0 && (
        <EvidenceSection title={t("recovery.drawer.reservationEvents")}>
          <ul className={styles.events}>
            {reservationEvents.map((event) => (
              <li key={event.id}>
                <Text variant="caption" color="secondary">
                  {fmt.formatInstant(event.createdAt, EVENT_TIME)}
                </Text>{" "}
                <Text as="span" variant="body" color="primary">
                  {eventWord(event.kind, t)}
                </Text>
              </li>
            ))}
          </ul>
        </EvidenceSection>
      )}
      {tableEvents.length > 0 && (
        <EvidenceSection title={t("recovery.drawer.tableEvents")}>
          <ul className={styles.events}>
            {tableEvents.map((event) => (
              <li key={event.id}>
                <Text variant="caption" color="secondary">
                  {fmt.formatTime(event.createdAt)}
                </Text>{" "}
                <Text as="span" variant="body" color="primary">
                  {t("recovery.drawer.tableChange", {
                    from: tableStatusWord(event.fromStatus as TableStatus, t),
                    to: tableStatusWord(event.toStatus as TableStatus, t),
                  })}
                </Text>
              </li>
            ))}
          </ul>
        </EvidenceSection>
      )}
      {waitlistEntries.length > 0 && (
        <EvidenceSection title={t("recovery.drawer.waitlist")}>
          <ul className={styles.events}>
            {waitlistEntries.map((entry) => (
              <li key={entry.id}>
                <Text as="span" variant="body" color="primary">
                  {t("recovery.drawer.waitlistEntry", {
                    status: waitlistWord(entry.status, t),
                    size: entry.partySize,
                  })}
                </Text>
              </li>
            ))}
          </ul>
        </EvidenceSection>
      )}
      {deposit && (
        <EvidenceSection title={t("recovery.drawer.deposit")}>
          <Text variant="body" color="primary">
            {t("recovery.drawer.depositState", {
              amount: formatCurrencyFromCents(deposit.amountCents, deposit.currency, fmt.locale),
              status: deposit.upgradeFeeChargedCents
                ? t("timeline.deposit.upgradeFeeCharged", {
                    charged: formatCurrencyFromCents(
                      deposit.upgradeFeeChargedCents,
                      deposit.currency,
                      fmt.locale
                    ),
                  })
                : (depositStatusWord(deposit.status, t) ?? humanize(deposit.status)),
            })}
          </Text>
        </EvidenceSection>
      )}
      {recoveryCase.resolutionNote && (
        <EvidenceSection title={t("recovery.drawer.savedReply")}>
          <Text variant="body" color="secondary">
            {recoveryCase.resolutionNote}
          </Text>
        </EvidenceSection>
      )}
    </Stack>
  );
}

/**
 * The case dossier: the assembled night-of evidence plus the host's three moves.
 * Drafting is preview-then-confirm: nothing is written until "Confirm draft".
 */
export function RecoveryCaseDrawer({
  venueId,
  recoveryCase,
  open,
  onClose,
}: RecoveryCaseDrawerProps) {
  // Keep rendering the last selected case while it closes: unmounting
  // CaseDrawerBody (and the rialto Drawer inside it) the instant the parent
  // nulls out `recoveryCase` would tear the whole subtree out of the React
  // tree in the same commit that `open` goes false, before the Drawer's own
  // AnimatePresence ever gets to animate the exit.
  const [lastCase, setLastCase] = useState(recoveryCase);
  if (recoveryCase !== null && recoveryCase !== lastCase) setLastCase(recoveryCase);
  const displayCase = recoveryCase ?? lastCase;
  const shownIdRef = useRef(displayCase?.id);
  useEffect(() => {
    shownIdRef.current = displayCase?.id;
  }, [displayCase?.id]);
  if (!displayCase) return null;
  return (
    <CaseDrawerBody
      key={displayCase.id}
      venueId={venueId}
      recoveryCase={displayCase}
      open={open}
      onClose={onClose}
      // The save may finish after staff opened another case, which must stay open.
      onSettled={() => {
        if (shownIdRef.current === displayCase.id) onClose();
      }}
    />
  );
}

function CaseDrawerBody({
  venueId,
  recoveryCase,
  open,
  onClose,
  onSettled,
}: RecoveryCaseDrawerProps & { recoveryCase: RecoveryCase; onSettled: () => void }) {
  const { t } = useTranslation();
  const update = useUpdateRecoveryCase();
  // Nothing leaves or changes the case until its save has ended (ADR-057 rule 4).
  const pending = update.isPending || undefined;
  const [reply, setReply] = useState<string | null>(null);
  const [error, setError] = useState<ReturnType<typeof describeApiError> | null>(null);

  // CaseDrawerBody now stays mounted across a close (its parent retains the
  // last case so the Drawer can exit-animate), so reopening the SAME case
  // never remounts it either — reset the preview/error state on every open,
  // not just on mount, or a stale draft/error from the last visit survives.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setReply(null);
      setError(null);
    }
  }

  const apply = async (
    body: { status: RecoveryCaseStatus; resolutionNote?: string },
    closeAfter: boolean
  ) => {
    if (pending) return;
    setError(null);
    try {
      await update.mutateAsync({ venueId, id: recoveryCase.id, body });
      setReply(null);
      if (closeAfter) onSettled();
    } catch (err) {
      setError(describeApiError(err, t));
    }
  };

  const previewing = reply !== null;
  const suggestedReply = recoveryCase.resolutionNote ?? buildDraftReply(recoveryCase, t);
  // The server refuses every change to a closed case, so it is there to read.
  const closed = recoveryCase.status === "RESOLVED" || recoveryCase.status === "DISMISSED";

  const footer = previewing ? (
    <Stack direction="row" gap="sm" justify="end">
      <Button
        variant="ghost"
        aria-disabled={pending}
        onClick={() => {
          if (!pending) setReply(null);
        }}
      >
        {t("recovery.drawer.back")}
      </Button>
      <Button
        variant="primary"
        disabled={reply.trim().length === 0}
        aria-disabled={pending}
        onClick={() => void apply({ status: "DRAFTED", resolutionNote: reply }, false)}
      >
        {t("recovery.drawer.confirmDraft")}
      </Button>
    </Stack>
  ) : closed ? undefined : (
    <Stack direction="row" gap="sm" justify="end" className={styles.footer}>
      <ConfirmButton
        variant="ghost"
        aria-disabled={pending}
        ask={{
          title: t("recovery.drawer.dismissAsk.title"),
          description: t("recovery.drawer.dismissAsk.description"),
          confirmLabel: t("recovery.drawer.dismissAsk.confirm"),
          keepLabel: t("recovery.drawer.dismissAsk.keep"),
        }}
        onConfirm={() => void apply({ status: "DISMISSED" }, true)}
      >
        {t("recovery.drawer.dismiss")}
      </ConfirmButton>
      <ConfirmButton
        variant="secondary"
        aria-disabled={pending}
        ask={{
          title: t("recovery.drawer.resolveAsk.title"),
          description: t("recovery.drawer.resolveAsk.description"),
          confirmLabel: t("recovery.drawer.resolveAsk.confirm"),
          keepLabel: t("recovery.drawer.resolveAsk.keep"),
        }}
        onConfirm={() => void apply({ status: "RESOLVED" }, true)}
      >
        {t("recovery.drawer.resolve")}
      </ConfirmButton>
      <Button
        variant="primary"
        aria-disabled={pending}
        onClick={() => {
          if (!pending) setReply(suggestedReply);
        }}
      >
        {t("recovery.drawer.draftReply")}
      </Button>
    </Stack>
  );

  return (
    <Drawer
      open={open}
      onClose={() => {
        if (!pending) onClose();
      }}
      hasUnsavedChanges={previewing && reply !== suggestedReply && !pending}
      title={t("recovery.drawer.title")}
      side="right"
      footer={footer}
    >
      <Stack gap="md">
        {error && (
          <ErrorRetryBanner
            title={t("recovery.drawer.updateError")}
            error={error.detail}
            details={error.raw}
          />
        )}
        {previewing ? (
          <TextArea
            label={t("recovery.drawer.replyPreview")}
            hint={t("recovery.drawer.replyHint")}
            rows={8}
            value={reply}
            onChange={(event) => setReply(event.target.value)}
            readOnly={pending}
          />
        ) : (
          <Evidence recoveryCase={recoveryCase} />
        )}
      </Stack>
    </Drawer>
  );
}
