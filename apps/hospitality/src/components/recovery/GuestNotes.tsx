import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Badge, Button, Heading, Text } from "@mattbutlerengineering/rialto";
import type { GuestNote } from "@mbe/types";
import { useGuestNotes } from "../../hooks/useRecoveryCases.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { describeApiError } from "../../lib/describe-api-error.js";
import { ErrorRetryBanner } from "../ErrorRetryBanner.js";
import { tagWords, VISIT_TIME } from "./evidence-words.js";
import styles from "./GuestNotes.module.css";

/** Shown before "Show all", so the notes never push the rest of the page far down. */
const FIRST_SHOWN = 3;

function NoteRow({ note }: { readonly note: GuestNote }) {
  const { t } = useTranslation();
  const fmt = useVenueFormat();
  const { reservation } = note;

  return (
    <li className={styles.row}>
      <Text variant="body" color="primary" className={styles.comment}>
        {note.comment}
      </Text>
      <div className={styles.meta}>
        <Badge variant="neutral" size="sm">
          {t("recovery.rating", { rating: note.rating })}
        </Badge>
        {note.tags.length > 0 && (
          <Text as="span" variant="caption" color="secondary">
            {tagWords(note.tags, t)}
          </Text>
        )}
        <Link
          className={styles.link}
          to={`/timeline?date=${reservation.date}&selected=${reservation.id}`}
        >
          {[
            reservation.guestName ?? t("reservations.guestFallback"),
            fmt.formatInstant(reservation.startTime, VISIT_TIME),
          ].join(" · ")}
        </Link>
      </div>
    </li>
  );
}

/**
 * What guests who rated their visit 4 or 5 wrote to the team (#15045). Lower ratings open a
 * case on the Recovery Desk instead. Takes no room when there is nothing to read.
 */
export function GuestNotes({ venueId }: { readonly venueId: string }) {
  const { t } = useTranslation();
  const headingId = useId();
  const [showAll, setShowAll] = useState(false);
  const { data, error, refetch } = useGuestNotes({ venueId });
  const failure = error ? describeApiError(error, t) : null;
  const notes = data ?? [];
  if (!failure && notes.length === 0) return null;

  return (
    <section aria-labelledby={headingId} className={styles.section}>
      <Heading level={2} size={4} id={headingId}>
        {t("recovery.notes.title")}
      </Heading>
      {failure && (
        <ErrorRetryBanner
          title={t("recovery.notes.loadError")}
          error={failure.detail}
          details={failure.raw}
          onRetry={() => void refetch()}
        />
      )}
      {notes.length > 0 && (
        <ul className={styles.list} aria-labelledby={headingId}>
          {(showAll ? notes : notes.slice(0, FIRST_SHOWN)).map((note) => (
            <NoteRow key={note.id} note={note} />
          ))}
        </ul>
      )}
      {notes.length > FIRST_SHOWN && (
        <Button
          variant="ghost"
          size="sm"
          className={styles.more}
          onClick={() => setShowAll((shown) => !shown)}
        >
          {showAll
            ? t("recovery.notes.showFewer")
            : t("recovery.notes.showAll", { count: notes.length })}
        </Button>
      )}
    </section>
  );
}
