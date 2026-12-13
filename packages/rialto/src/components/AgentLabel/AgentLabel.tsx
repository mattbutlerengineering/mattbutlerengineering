import { forwardRef, type ReactNode } from "react";
import { Popover } from "../Popover/Popover";
import { cn } from "../../utils/class-composer";
import { useRialtoLocale } from "../../i18n/RialtoLocaleProvider";
import styles from "./AgentLabel.module.css";

/**
 * A small "AI" badge for a record or card the agent wrote. With something to
 * explain it is a button that opens a popover: what the agent did, which data it
 * used and a reminder to verify. With nothing to explain it is plain text, never
 * a button that opens an empty panel.
 *
 * Not for: a status that changes (use Badge), or a hint with no detail (use Tooltip).
 * @example
 * <AgentLabel did="Moved the party to table 4" dataUsed={["Floor plan"]} />
 * @keyboard Enter / Space - Opens or closes the explanation
 * @keyboard Escape - Closes it and returns focus to the badge
 */
export interface AgentLabelProps {
  /** What the agent did, in a sentence. */
  did?: ReactNode;
  /** The data the agent used, one entry each (e.g. "Tonight's covers"). */
  dataUsed?: readonly string[];
  /** Badge text. Defaults to the locale's "AI". */
  label?: string;
  className?: string;
}

export const AgentLabel = forwardRef<HTMLDivElement, AgentLabelProps>(function AgentLabel(
  { did, dataUsed, label, className },
  ref
) {
  const { messages: t } = useRialtoLocale();
  const text = label ?? t.agentLabel;
  const used = dataUsed ?? [];
  const hasDetail = Boolean(did) || used.length > 0;

  if (!hasDetail) {
    return (
      <div ref={ref} className={cn(styles.badge, className)}>
        {text}
      </div>
    );
  }

  return (
    <Popover
      ref={ref}
      className={className}
      title={t.agentLabelTitle}
      placement="bottom"
      trigger={
        <button
          type="button"
          className={cn(styles.badge, styles.button)}
          aria-label={t.agentLabelButton(text)}
        >
          {text}
        </button>
      }
    >
      <div className={styles.detail}>
        {did && <p className={styles.did}>{did}</p>}
        {used.length > 0 && (
          <>
            <p className={styles.heading}>{t.agentLabelDataUsed}</p>
            <ul className={styles.list}>
              {used.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </>
        )}
        <p className={styles.verify}>{t.agentLabelVerify}</p>
      </div>
    </Popover>
  );
});

AgentLabel.displayName = "AgentLabel";
