import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import type { HandoffDraft } from "./types.js";
import styles from "./HandoffCard.module.css";

/** `confirm` waits for staff, `sending` is in flight, `waiting` is done, `failed` kept the composer on. */
export type HandoffPhase = "confirm" | "sending" | "waiting" | "failed";

export interface HandoffCardProps {
  draft: HandoffDraft;
  phase: HandoffPhase;
  onConfirm: () => void;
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
 * Shows exactly what a manager will receive, then the wait once it is sent.
 */
export function HandoffCard({ draft, phase, onConfirm, onCancel }: HandoffCardProps) {
  const { messages: t } = useRialtoLocale();
  const href = safeHref(draft.transcriptHref);
  const asking = phase === "confirm" || phase === "sending" || phase === "failed";
  return (
    <section
      className={styles.card}
      aria-label={asking ? t.handoffTitle : t.handoffWaiting(draft.manager)}
    >
      {phase === "waiting" ? (
        <p className={styles.waiting} role="status">
          {t.handoffWaiting(draft.manager)}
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
      </dl>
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
            onClick={onConfirm}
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
