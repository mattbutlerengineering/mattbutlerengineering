import { useId, useState } from "react";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import type { HandoffDraft } from "./types.js";
import styles from "./HandoffCard.module.css";

/** `confirm` waits for staff, `sending` is in flight, `waiting` is done, `failed` kept the composer on. */
export type HandoffPhase = "confirm" | "sending" | "waiting" | "failed";

export interface HandoffConfirmOverrides {
  recipientId?: string;
  recipientLabel?: string;
  note?: string;
}

export interface HandoffCardProps {
  draft: HandoffDraft;
  phase: HandoffPhase;
  onConfirm: (overrides?: HandoffConfirmOverrides) => void;
  onCancel: () => void;
}

function safeHref(href: string | undefined): string | undefined {
  return (
    href &&
    (href.startsWith("/") && !href.startsWith("//")
      ? href
      : /^https:\/\//.test(href)
        ? href
        : undefined)
  );
}

/**
 * Shows exactly what a teammate or manager will receive, then the wait once it is sent.
 */
export function HandoffCard({ draft, phase, onConfirm, onCancel }: HandoffCardProps) {
  const { messages: t } = useRialtoLocale();
  const recipientSelectId = useId();
  const noteInputId = useId();
  const recipients = draft.recipients;
  const [selectedRecipientId, setSelectedRecipientId] = useState(
    () => draft.defaultRecipientId ?? recipients?.[0]?.id ?? ""
  );
  const [note, setNote] = useState(draft.note ?? "");

  const selectedRecipient = recipients?.find((r) => r.id === selectedRecipientId);
  const waitingLabel = selectedRecipient?.label ?? draft.manager;
  const href = safeHref(draft.transcriptHref);
  const asking = phase === "confirm" || phase === "sending" || phase === "failed";

  const handleConfirm = () => {
    const overrides: HandoffConfirmOverrides = {};
    if (selectedRecipient) {
      overrides.recipientId = selectedRecipient.id;
      overrides.recipientLabel = selectedRecipient.label;
    }
    const trimmedNote = note.trim();
    if (draft.editableNote && trimmedNote) {
      overrides.note = trimmedNote;
    }
    onConfirm(Object.keys(overrides).length > 0 ? overrides : undefined);
  };

  return (
    <section
      className={styles.card}
      aria-label={asking ? t.handoffTitle : t.handoffWaiting(waitingLabel)}
    >
      {phase === "waiting" ? (
        <p className={styles.waiting} role="status">
          {t.handoffWaiting(waitingLabel)}
        </p>
      ) : (
        <p className={styles.title}>{t.handoffTitle}</p>
      )}
      <dl className={styles.fields}>
        <dt>{t.handoffReason}</dt>
        <dd>{draft.reason}</dd>
        <dt>{t.handoffSummary}</dt>
        <dd>{draft.summary}</dd>
        <dt>{t.handoffNextStep}</dt>
        <dd>{draft.suggestedNextStep}</dd>
        {draft.pendingActions && draft.pendingActions.length > 0 && (
          <>
            <dt>{t.handoffPendingActions}</dt>
            <dd>
              <ul className={styles.pendingList}>
                {draft.pendingActions.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </dd>
          </>
        )}
      </dl>
      {asking && recipients && recipients.length > 0 && (
        <label className={styles.fieldLabel} htmlFor={recipientSelectId}>
          <span>{t.handoffRecipient}</span>
          <select
            id={recipientSelectId}
            className={styles.select}
            value={selectedRecipientId}
            onChange={(e) => setSelectedRecipientId(e.target.value)}
            disabled={phase === "sending"}
          >
            {recipients.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {asking && draft.editableNote && (
        <label className={styles.fieldLabel} htmlFor={noteInputId}>
          <span>{t.handoffNote}</span>
          <textarea
            id={noteInputId}
            className={styles.noteInput}
            rows={2}
            value={note}
            placeholder={t.handoffNotePlaceholder}
            onChange={(e) => setNote(e.target.value)}
            disabled={phase === "sending"}
          />
        </label>
      )}
      {href && (
        <a className={styles.link} href={href}>
          {t.handoffTranscript}
        </a>
      )}
      {phase === "failed" && (
        <p className={styles.error} role="alert">
          {t.handoffFailed}
        </p>
      )}
      {asking && (
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.confirm}
            onClick={handleConfirm}
            disabled={phase === "sending"}
          >
            {phase === "sending" ? t.handoffSending : t.handoffConfirm}
          </button>
          <button
            type="button"
            className={styles.cancel}
            onClick={onCancel}
            disabled={phase === "sending"}
          >
            {t.cancel}
          </button>
        </div>
      )}
    </section>
  );
}
